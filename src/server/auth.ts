import type { LoginProvider } from "../shared/schema.js";
import { randomToken, sha256 } from "./crypto.js";
import type { Db } from "./db.js";

export type SessionKind = "setup" | "owner";
/** `subject` is the provider's permanent account id. `label` is for display only: names and emails change hands. */
export type Identity = { provider: LoginProvider; subject: string; label: string };
type StateKind = "manifest" | LoginProvider;
const TTL: Record<SessionKind, number> = { setup: 3600, owner: 7 * 24 * 3600 };

/** Only hashes of session tokens, states and the setup code are stored. */
export class Auth {
  constructor(private db: Db) {}

  async owner() {
    const [row] = await this.db.query<Identity>(
      "SELECT owner_provider AS provider, owner_subject AS subject, owner_label AS label FROM instance WHERE owner_subject IS NOT NULL");
    return row ?? null;
  }

  /** Returns a fresh setup code while nobody owns the instance. Older codes stop working. */
  async issueSetupCode() {
    const code = randomToken(18);
    const rows = await this.db.query(
      "UPDATE instance SET setup_token_hash = $1 WHERE owner_subject IS NULL RETURNING id", [sha256(code)]);
    return rows.length ? code : null;
  }
  async checkSetupCode(code: string) {
    const rows = await this.db.query(
      "SELECT 1 FROM instance WHERE owner_subject IS NULL AND setup_token_hash = $1", [sha256(code)]);
    return rows.length > 0;
  }

  /** The first sign-in wins, atomically. After that only the same account is the owner. */
  async claim(who: Identity) {
    return this.db.tx(async (q) => {
      const rows = await q.query(
        `UPDATE instance SET owner_provider = $1, owner_subject = $2, owner_label = $3, claimed_at = now(), setup_token_hash = NULL
         WHERE owner_subject IS NULL RETURNING id`, [who.provider, who.subject, who.label]);
      if (rows.length) await q.query("DELETE FROM sessions WHERE kind = 'setup'");
      return rows.length > 0;
    });
  }
  async rememberLabel(label: string) {
    await this.db.query("UPDATE instance SET owner_label = $1", [label]);
  }

  async createSession(kind: SessionKind) {
    const token = randomToken();
    await this.db.query("DELETE FROM sessions WHERE expires_at < now()");
    await this.db.query(
      "INSERT INTO sessions (token_hash, kind, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))",
      [sha256(token), kind, TTL[kind]]);
    return { token, maxAge: TTL[kind] };
  }
  async session(token: string | undefined): Promise<SessionKind | null> {
    if (!token) return null;
    const [row] = await this.db.query(
      `SELECT kind FROM sessions WHERE token_hash = $1 AND expires_at > now()
       AND (kind = 'owner' OR NOT EXISTS (SELECT 1 FROM instance WHERE owner_subject IS NOT NULL))`, [sha256(token)]);
    return row?.kind ?? null;
  }
  async endSession(token: string) {
    await this.db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
  }

  async createState(kind: StateKind, verifier: string | null = null, visitor = false) {
    const state = randomToken();
    await this.db.query("DELETE FROM oauth_states WHERE expires_at < now()");
    await this.db.query(
      "INSERT INTO oauth_states (state_hash, kind, verifier, visitor, expires_at) VALUES ($1, $2, $3, $4, now() + interval '1 hour')",
      [sha256(state), kind, verifier, visitor]);
    return state;
  }
  /** Single use. */
  async takeState(kind: StateKind, state: string) {
    const [row] = await this.db.query(
      "DELETE FROM oauth_states WHERE state_hash = $1 AND kind = $2 AND expires_at > now() RETURNING verifier, visitor", [sha256(state), kind]);
    return row ? { verifier: row.verifier as string | null, visitor: row.visitor as boolean } : null;
  }
}
