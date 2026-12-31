import { AUDIT_PAGE, defaultSettings, settingSchemas, type SettingKey, type Settings } from "../shared/schema.js";
import type { Vault } from "./crypto.js";
import type { Db, Queryable } from "./db.js";
import { Problem } from "./problem.js";

/** Who makes a change. During setup nobody has signed in yet. */
export type Actor = { label: string; setup: boolean };

/** Settings, encrypted secrets and the audit trail. */
export class Store {
  constructor(readonly db: Db, private vault: Vault) {}

  async get<K extends SettingKey>(key: K, q: Queryable = this.db): Promise<Settings[K]> {
    const [row] = await q.query("SELECT value FROM settings WHERE key = $1", [key]);
    // Settings saved by an older version lack newer fields; those get their defaults.
    const parsed = settingSchemas[key].safeParse(row && { ...defaultSettings[key], ...row.value });
    return (parsed.success ? parsed.data : defaultSettings[key]) as Settings[K];
  }
  async set<K extends SettingKey>(key: K, value: Settings[K], actor: Actor) {
    await this.db.tx(async (q) => {
      await this.authorize(actor, q);
      await q.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [key, JSON.stringify(value)]);
      await this.audit(actor.label, "settings.updated", { section: key }, q);
    });
  }

  /** Setup access ends the moment somebody owns the instance, also for a change already under way. */
  async authorize(actor: Actor, q: Queryable) {
    if (!actor.setup) return;
    const rows = await q.query("SELECT 1 FROM instance WHERE owner_subject IS NULL FOR UPDATE");
    if (!rows.length) throw new Problem(403, "not_allowed");
  }

  open = (name: string, sealed: string) => this.vault.open(name, sealed);
  async secret(name: string) {
    const [row] = await this.db.query("SELECT sealed FROM secrets WHERE name = $1", [name]);
    return row ? this.vault.open(name, row.sealed) : null;
  }
  async setSecret(name: string, value: string | null, q: Queryable = this.db) {
    if (value === null) return void (await q.query("DELETE FROM secrets WHERE name = $1", [name]));
    await q.query(
      `INSERT INTO secrets (name, sealed) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed, updated_at = now()`, [name, this.vault.seal(name, value)]);
  }

  async audit(actor: string, action: string, detail: Record<string, unknown> = {}, q: Queryable = this.db) {
    await q.query("INSERT INTO audit_log (actor, action, detail) VALUES ($1, $2, $3::jsonb)", [actor, action, JSON.stringify(detail)]);
  }
  async auditLog(before?: string) {
    // `id` alone would mean the text in the result, where "9" comes after "10".
    const rows = await this.db.query(
      "SELECT id::text, at, actor, action, detail FROM audit_log WHERE $1::bigint IS NULL OR id < $1::bigint ORDER BY audit_log.id DESC LIMIT $2",
      [before ?? null, AUDIT_PAGE]);
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  }
}
