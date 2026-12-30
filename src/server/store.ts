import { defaultSettings, settingSchemas, type SettingKey, type Settings } from "../shared/schema.js";
import type { Vault } from "./crypto.js";
import type { Db, Queryable } from "./db.js";

/** Settings, encrypted secrets and the audit trail. */
export class Store {
  constructor(readonly db: Db, private vault: Vault) {}

  async get<K extends SettingKey>(key: K): Promise<Settings[K]> {
    const [row] = await this.db.query("SELECT value FROM settings WHERE key = $1", [key]);
    const parsed = settingSchemas[key].safeParse(row?.value);
    return (parsed.success ? parsed.data : defaultSettings[key]) as Settings[K];
  }
  async set<K extends SettingKey>(key: K, value: Settings[K], actor: string) {
    await this.db.tx(async (q) => {
      await q.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [key, JSON.stringify(value)]);
      await this.audit(actor, "settings.updated", { section: key }, q);
    });
  }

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
    const rows = await this.db.query(
      "SELECT id::text, at, actor, action, detail FROM audit_log WHERE $1::bigint IS NULL OR id < $1::bigint ORDER BY id DESC LIMIT 50",
      [before ?? null]);
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  }
}
