import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { migrations } from "./migrations.js";

export type Row = Record<string, any>;
export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(work: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Postgres when DATABASE_URL is set, otherwise Postgres compiled to WASM, stored in dataDir. */
export async function openDb(databaseUrl: string, dataDir?: string): Promise<Db> {
  const db = databaseUrl ? postgres(databaseUrl) : await embedded(dataDir);
  await migrate(db);
  return db;
}

function postgres(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10 });
  pool.on("error", (e) => console.error("Database connection lost:", e.message));
  const on = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T extends Row>(sql: string, params?: unknown[]) => (await c.query(sql, params)).rows as T[],
  });
  return {
    ...on(pool),
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(on(client));
        await client.query("COMMIT");
        return result;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function embedded(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lite = await PGlite.create(dataDir ? join(dataDir, "db") : undefined);
  const on = (c: Pick<PGlite, "query">): Queryable => ({
    query: async <T extends Row>(sql: string, params?: unknown[]) => (await c.query<T>(sql, params as any[])).rows,
  });
  return { ...on(lite), tx: (work) => lite.transaction((t) => work(on(t as any))) as Promise<any>, close: () => lite.close() };
}

async function migrate(db: Db) {
  await db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(727274)");
    await q.query("CREATE TABLE IF NOT EXISTS schema_migrations (id int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await q.query("SELECT id FROM schema_migrations")).map((r) => r.id));
    for (const [i, statements] of migrations.entries()) {
      if (done.has(i + 1)) continue;
      for (const sql of statements) await q.query(sql);
      await q.query("INSERT INTO schema_migrations (id) VALUES ($1)", [i + 1]);
    }
  });
}
