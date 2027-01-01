import { createHash, hkdfSync } from "node:crypto";
import type { Db, Queryable } from "./db.js";

/** Sign-ins belong to one address and end with a move. */
const LEFT_BEHIND = new Set(["schema_migrations", "sessions", "oauth_states"]);
type Table = { name: string; columns: string[] };
type Backup = { format: "mostlyme"; version: 1; schema: number; secret: string; tables: Record<string, string> };

/** Tells whether two instances share the secret, without saying anything about it. */
const fingerprint = (secret: string) => createHash("sha256").update(Buffer.from(hkdfSync("sha256", secret, "mostlyme", "backup-check", 32))).digest("base64url").slice(0, 22);
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const schema = async (q: Queryable) => Number((await q.query("SELECT max(id) AS n FROM schema_migrations"))[0]!.n);

/** Every table of ours, those that others refer to first. */
async function tables(q: Queryable): Promise<Table[]> {
  const columns = await q.query<{ name: string; columns: string[] }>(
    `SELECT t.table_name::text AS name, array_agg(c.column_name::text ORDER BY c.ordinal_position) AS columns
     FROM information_schema.tables t JOIN information_schema.columns c ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.is_generated = 'NEVER'
     WHERE t.table_schema = current_schema() AND t.table_type = 'BASE TABLE' GROUP BY t.table_name ORDER BY t.table_name`);
  const needs = await q.query<{ child: string; parent: string }>(
    `SELECT DISTINCT c.relname::text AS child, p.relname::text AS parent FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
     WHERE k.contype = 'f' AND c.relnamespace = current_schema()::regnamespace AND c.oid <> p.oid`);
  const left = columns.filter((t) => !LEFT_BEHIND.has(t.name)), sorted: Table[] = [];
  while (left.length) {
    const i = left.findIndex((t) => !needs.some((n) => n.child === t.name && left.some((x) => x.name === n.parent)));
    if (i < 0) throw new Error("Tables refer to each other in a circle");
    sorted.push(...left.splice(i, 1));
  }
  return sorted;
}

/** All data as text. Saved keys stay encrypted, everything else is readable. */
export async function exportData(db: Db, secret: string): Promise<string> {
  return db.tx(async (q) => {
    await q.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const backup: Backup = { format: "mostlyme", version: 1, schema: await schema(q), secret: fingerprint(secret), tables: {} };
    // As text from the database to the database: JavaScript would round large numbers and microseconds.
    for (const t of await tables(q)) backup.tables[t.name] = (await q.query(`SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]')::text AS rows FROM ${quoted(t.name)} t`))[0]!.rows;
    return JSON.stringify(backup);
  });
}

/** Fills an instance that nobody owns yet. Says how many rows came over. */
export async function importData(db: Db, secret: string, text: string): Promise<number> {
  let backup: Backup;
  try { backup = JSON.parse(text); } catch { throw new Error("This is not a MostlyMe export"); }
  if (backup?.format !== "mostlyme" || backup.version !== 1) throw new Error("This is not a MostlyMe export");
  if (backup.secret !== fingerprint(secret)) throw new Error("This instance has a different MOSTLYME_SECRET. Saved keys could not be read, so give it the one the data comes from");
  return db.tx(async (q) => {
    const here = await schema(q);
    if (backup.schema !== here) throw new Error(`The export comes from ${backup.schema < here ? "an older" : "a newer"} version. Run the same version on both sides`);
    const [owned] = await q.query("SELECT 1 FROM instance WHERE owner_subject IS NOT NULL FOR UPDATE");
    if (owned) throw new Error("This instance has an owner already, and importing would replace everything in it");
    const all = await tables(q);
    if (Object.keys(backup.tables).sort().join() !== all.map((t) => t.name).sort().join()) throw new Error("The export does not fit this database");
    await q.query(`TRUNCATE ${[...all.map((t) => t.name), "sessions", "oauth_states"].map(quoted).join(", ")}`);
    let count = 0;
    for (const t of all) {
      const list = t.columns.map(quoted).join(", ");
      await q.query(`INSERT INTO ${quoted(t.name)} (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM jsonb_populate_recordset(NULL::${quoted(t.name)}, $1::jsonb)`, [backup.tables[t.name]]);
      count += Number((await q.query(`SELECT count(*) AS n FROM ${quoted(t.name)}`))[0]!.n);
      // New rows go on counting where the old ones stopped.
      for (const c of t.columns) {
        const [seq] = await q.query("SELECT pg_get_serial_sequence($1, $2) AS name", [quoted(t.name), c]);
        if (seq!.name) await q.query(`SELECT setval($1::text::regclass, coalesce(max(${quoted(c)}), 1)::bigint, count(*) > 0) FROM ${quoted(t.name)}`, [seq!.name]);
      }
    }
    return count;
  });
}
