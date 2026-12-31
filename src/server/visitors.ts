import type { Invite } from "../shared/schema.js";
import type { Identity } from "./auth.js";
import { randomToken, sha256 } from "./crypto.js";
import type { Db } from "./db.js";
import { Problem } from "./problem.js";
import type { Viewer } from "./reader.js";

export type Visitor = { id: string; label: string | null; rank: Exclude<Viewer, 9>; /** Known when they signed in with an account that has one. */ email: string | null };
export const VISITOR_DAYS = 30;

/** People who ask questions, and how much each of them may see. */
export class Visitors {
  constructor(private db: Db) {}

  /** Access is worked out on every request, so a withdrawn invitation stops working at once. */
  async find(token: string | undefined): Promise<Visitor | null> {
    if (!token) return null;
    const [row] = await this.db.query(
      `SELECT v.id::text, coalesce(i.label, v.label) AS label, CASE WHEN i.id IS NOT NULL THEN 3 WHEN v.subject IS NOT NULL THEN 2 ELSE 1 END AS rank,
         CASE WHEN v.provider = 'google' AND v.label LIKE '%@%' THEN v.label END AS email
       FROM visitors v LEFT JOIN invites i ON i.id = v.invite_id AND i.expires_at > now()
       WHERE v.token_hash = $1 AND v.expires_at > now()`, [sha256(token)]);
    return (row as Visitor | undefined) ?? null;
  }

  /** A new token each time access changes, so one person's conversations never pass to the next on a shared browser. */
  async create(who: { identity?: Identity; inviteId?: string } = {}) {
    const token = randomToken();
    await this.db.query("DELETE FROM visitors WHERE expires_at < now()");
    await this.db.query(
      `INSERT INTO visitors (token_hash, provider, subject, label, invite_id, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
      [sha256(token), who.identity?.provider ?? null, who.identity?.subject ?? null, who.identity?.label ?? null, who.inviteId ?? null, VISITOR_DAYS]);
    return token;
  }

  async forget(token: string) {
    await this.db.query("DELETE FROM visitors WHERE token_hash = $1", [sha256(token)]);
  }

  async invite(label: string, days: number) {
    const token = randomToken(24);
    await this.db.query("INSERT INTO invites (token_hash, label, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))", [sha256(token), label, days]);
    return token;
  }
  async redeem(token: string) {
    const [row] = await this.db.query("UPDATE invites SET last_used_at = now() WHERE token_hash = $1 AND expires_at > now() RETURNING id::text", [sha256(token)]);
    return row ? this.create({ inviteId: row.id }) : null;
  }
  async invites(): Promise<Invite[]> {
    const rows = await this.db.query("SELECT id::text, label, expires_at, last_used_at FROM invites WHERE expires_at > now() ORDER BY invites.id DESC");
    return rows.map((r) => ({ id: r.id, label: r.label, expiresAt: new Date(r.expires_at).toISOString(), lastUsedAt: r.last_used_at && new Date(r.last_used_at).toISOString() }));
  }
  async withdraw(id: string) {
    const [row] = await this.db.query("DELETE FROM invites WHERE id = $1 RETURNING label", [id]);
    if (!row) throw new Problem(404, "not_found");
    return row.label as string;
  }

  async counted(who: string) {
    const [row] = await this.db.query("SELECT count FROM message_counts WHERE day = current_date AND who = $1", [who]);
    return (row?.count as number | undefined) ?? 0;
  }
  /** Counts a message against each key, or refuses it without counting. */
  async count(limits: [who: string, max: number][], error = "message_limit") {
    await this.db.tx(async (q) => {
      await q.query("DELETE FROM message_counts WHERE day < current_date");
      for (const [who, max] of limits) {
        const [row] = await q.query(
          `INSERT INTO message_counts (day, who, count) VALUES (current_date, $1, 1)
           ON CONFLICT (day, who) DO UPDATE SET count = message_counts.count + 1 RETURNING count`, [who]);
        if (row!.count > max) throw new Problem(429, error);
      }
    });
  }
}
