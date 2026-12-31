import type { AccessKey } from "../shared/schema.js";
import { randomToken, sha256 } from "./crypto.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const MAX_KEYS = 20;

/** Keys the owner's own AI tools use over MCP. Only a hash is kept, so a key is shown once. */
export class AccessKeys {
  constructor(private store: Store) {}

  async create(label: string, by: string) {
    // 256 random bits, with a prefix that scanners for leaked secrets can recognise.
    const key = `owm_${randomToken()}`;
    await this.store.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext('access_keys'))");
      const [row] = await q.query("SELECT count(*)::int AS n FROM access_keys");
      if (row!.n >= MAX_KEYS) throw new Problem(409, "too_many_keys");
      await q.query("INSERT INTO access_keys (key_hash, label) VALUES ($1, $2)", [sha256(key), label]);
      await this.store.audit(by, "key.created", { label }, q);
    });
    return key;
  }
  async list(): Promise<AccessKey[]> {
    const rows = await this.store.db.query("SELECT id::text, label, created_at, last_used_at FROM access_keys ORDER BY access_keys.id DESC");
    return rows.map((r) => ({ id: r.id, label: r.label, createdAt: new Date(r.created_at).toISOString(), lastUsedAt: r.last_used_at && new Date(r.last_used_at).toISOString() }));
  }
  async remove(id: string, by: string) {
    await this.store.db.tx(async (q) => {
      const [row] = await q.query("DELETE FROM access_keys WHERE id = $1 RETURNING label", [id]);
      if (!row) throw new Problem(404, "not_found");
      await this.store.audit(by, "key.removed", { label: row.label }, q);
    });
  }
  /** Whose key this is, or null. Checked on every call, so a removed key stops working at once. */
  async find(key: string) {
    const [row] = await this.store.db.query("UPDATE access_keys SET last_used_at = now() WHERE key_hash = $1 RETURNING label", [sha256(key)]);
    return (row?.label as string | undefined) ?? null;
  }
}
