import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ConnectRequest } from "../shared/schema.js";
import { randomToken, sha256, Vault } from "./crypto.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

export const SCOPE = "owner";
const CODE_SECONDS = 120, ACCESS_SECONDS = 3600, REFRESH_DAYS = 60, REQUEST_MS = 15 * 60_000;
/** A client that lost the answer, or asked twice at once, may use its refresh token again for this long. */
const AGAIN_SECONDS = 60;
const MAX_APPS = 20;
/** Where the apps we know send people back to. Anything else is allowed, with a warning. */
const KNOWN = new Set(["chatgpt.com", "claude.ai", "claude.com"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const known = (host: string) => KNOWN.has(host) || LOOPBACK.has(host);
/** The second one is only for the owner and always asks for a sign-in, also while the first is open to everybody. */
export const MCP_PATHS = ["/mcp", "/mcp/owner"] as const;
export type McpPath = (typeof MCP_PATHS)[number];

const Client = z.object({ name: z.string(), redirects: z.array(z.string()) });
const Asked = z.object({ client: z.string(), name: z.string(), redirect: z.string(), state: z.string().nullable(), challenge: z.string(), until: z.number() });
type Asked = z.infer<typeof Asked>;

/** An error in the words of OAuth. It is read by a program, so it is not translated. */
export class OAuthError extends Error {
  constructor(readonly code: string, readonly status: 400 | 401 | 429 = 400) { super(code); }
}

function returnAddress(raw: string): URL | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (Buffer.byteLength(raw) > 500 || url.hash || raw.includes("#") || url.username || url.password) return null;
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)) ? url : null;
}

/**
 * Lets the owner connect apps that cannot send a key, such as ChatGPT. The owner signs in to the dashboard and agrees there.
 * What an app registers, and what it asks for, travels sealed with the app itself, so strangers cannot fill the database.
 */
export class OAuth {
  constructor(private store: Store, private vault: Vault, private issuer: string, private dashboard: string) {}

  /** Tells a program where to ask for access. */
  challenge(path: McpPath, wrong: boolean) {
    return `Bearer ${wrong ? 'error="invalid_token", ' : ""}resource_metadata="${this.issuer}/.well-known/oauth-protected-resource${path}", scope="${SCOPE}"`;
  }
  resourceMetadata(path: McpPath, name: string) {
    return { resource: this.issuer + path, authorization_servers: [this.issuer], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: name };
  }
  serverMetadata() {
    return {
      issuer: this.issuer, authorization_endpoint: `${this.dashboard}/oauth/authorize`, token_endpoint: `${this.issuer}/oauth/token`, registration_endpoint: `${this.issuer}/oauth/register`,
      scopes_supported: [SCOPE], response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
    };
  }

  register(input: unknown) {
    const parsed = z.object({ client_name: z.string().optional(), redirect_uris: z.array(z.string()).min(1).max(5) }).safeParse(input);
    if (!parsed.success) throw new OAuthError("invalid_client_metadata");
    const { redirect_uris: redirects, client_name } = parsed.data;
    if (!redirects.every(returnAddress)) throw new OAuthError("invalid_redirect_uri");
    const name = (client_name ?? "").replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 60) || returnAddress(redirects[0]!)!.hostname;
    return {
      client_id: this.vault.seal("oauth.client", JSON.stringify({ name, redirects })), client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: redirects,
      token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: SCOPE,
    };
  }

  private unseal<T extends z.ZodType>(label: string, sealed: string, schema: T): z.infer<T> | null {
    try { return schema.parse(JSON.parse(this.vault.open(label, sealed))); } catch { return null; }
  }

  /** Where to go from the address an app opened: to the question for the owner, or back with an error. Never back to an address that the app did not register. */
  authorize(query: Record<string, string | undefined>): string {
    const client = this.unseal("oauth.client", query.client_id ?? "", Client), redirect = query.redirect_uri ?? client?.redirects[0] ?? "";
    if (!client || !client.redirects.some((r) => same(r, redirect))) throw new Problem(400, "connect_invalid");
    const state = query.state ?? null;
    const fail = (error: string) => {
      // Anybody can register any address, so a link to us must not lead to one without the owner having seen it.
      if (!known(new URL(redirect).hostname)) throw new Problem(400, "connect_invalid");
      return this.back({ redirect, state }, { error });
    };
    if (query.response_type !== "code") return fail("unsupported_response_type");
    if (query.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(query.code_challenge ?? "") || Buffer.byteLength(state ?? "") > 2000) return fail("invalid_request");
    if (query.resource !== undefined && !this.ours(query.resource)) return fail("invalid_target");
    if (query.scope && !query.scope.split(" ").includes(SCOPE)) return fail("invalid_scope");
    const asked: Asked = { client: sha256(query.client_id!), name: client.name, redirect, state, challenge: query.code_challenge!, until: Date.now() + REQUEST_MS };
    return `/admin#connect/${this.vault.seal("oauth.request", JSON.stringify(asked))}`;
  }
  private ours = (resource: string) => ["", ...MCP_PATHS].some((path) => this.issuer + path === resource.replace(/\/$/, ""));
  private back({ redirect, state }: { redirect: string; state: string | null }, result: { code: string } | { error: string }) {
    const url = new URL(redirect);
    for (const [key, value] of Object.entries({ ...result, state, iss: this.issuer })) if (value !== null) url.searchParams.set(key, value);
    return url.href;
  }
  private asked(sealed: string) {
    const asked = this.unseal("oauth.request", sealed, Asked);
    if (!asked || asked.until < Date.now()) throw new Problem(400, "connect_expired");
    return asked;
  }

  look(sealed: string): ConnectRequest {
    const { name, redirect } = this.asked(sealed), { hostname } = new URL(redirect);
    return { name, host: hostname, local: LOOPBACK.has(hostname), known: known(hostname) };
  }
  /** The owner's answer. Returns where their browser goes next. */
  async decide(sealed: string, allow: boolean, by: string) {
    const asked = this.asked(sealed);
    if (!allow) return this.back(asked, { error: "access_denied" });
    const code = randomToken();
    await this.store.db.tx(async (q) => {
      await q.query("DELETE FROM oauth_codes WHERE expires_at < now()");
      await q.query("INSERT INTO oauth_codes (code_hash, client_hash, redirect_uri, challenge, label, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))",
        [sha256(code), asked.client, asked.redirect, asked.challenge, asked.name, CODE_SECONDS]);
      await this.store.audit(by, "app.connected", { label: asked.name, host: new URL(asked.redirect).hostname }, q);
    });
    return this.back(asked, { code });
  }

  async token(form: Record<string, unknown>) {
    const text = (key: string) => (typeof form[key] === "string" ? form[key] : "");
    if (form.resource !== undefined && !this.ours(text("resource"))) throw new OAuthError("invalid_target");
    const client = text("client_id");
    if (!this.unseal("oauth.client", client, Client)) throw new OAuthError("invalid_client", 401);
    if (text("grant_type") === "authorization_code") return this.exchange(text("code"), sha256(client), text("redirect_uri"), text("code_verifier"));
    if (text("grant_type") === "refresh_token") return this.refresh(text("refresh_token"), sha256(client));
    throw new OAuthError("unsupported_grant_type");
  }

  private async exchange(code: string, client: string, redirect: string, verifier: string) {
    // Gone after the first try, whether it was right or not.
    const [row] = await this.store.db.query("DELETE FROM oauth_codes WHERE code_hash = $1 AND expires_at > now() RETURNING client_hash, redirect_uri, challenge, label", [sha256(code)]);
    if (!row || row.client_hash !== client || row.redirect_uri !== redirect || !/^[\w.~-]{43,128}$/.test(verifier) || !equal(sha256(verifier), row.challenge)) throw new OAuthError("invalid_grant");
    return this.store.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext('access_keys'))");
      await q.query("DELETE FROM oauth_tokens WHERE expires_at < now()");
      await q.query("DELETE FROM access_keys WHERE client_hash IS NOT NULL AND NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.key_id = access_keys.id)");
      const [{ n }] = await q.query("SELECT count(*)::int AS n FROM access_keys WHERE client_hash IS NOT NULL") as [{ n: number }];
      if (n >= MAX_APPS) throw new OAuthError("invalid_grant");
      const [app] = await q.query("INSERT INTO access_keys (client_hash, label) VALUES ($1, $2) RETURNING id", [client, row.label]);
      return this.issue(app!.id, q);
    });
  }

  private async refresh(token: string, client: string) {
    const answer = await this.store.db.tx(async (q) => {
      const [row] = await q.query(
        `SELECT t.key_id, k.label, t.used_at < now() - make_interval(secs => $3) AS late FROM oauth_tokens t JOIN access_keys k ON k.id = t.key_id
         WHERE t.token_hash = $1 AND t.kind = 'refresh' AND t.expires_at > now() AND k.client_hash = $2 FOR UPDATE OF t`, [sha256(token), client, AGAIN_SECONDS]);
      if (!row) return null;
      // Somebody uses a token that was exchanged long ago: it was copied. Neither side keeps access.
      if (row.late) {
        await q.query("DELETE FROM access_keys WHERE id = $1", [row.key_id]);
        await this.store.audit(row.label, "app.cut_off", { label: row.label }, q);
        return null;
      }
      await q.query("UPDATE oauth_tokens SET used_at = coalesce(used_at, now()) WHERE token_hash = $1", [sha256(token)]);
      await q.query("DELETE FROM oauth_tokens WHERE key_id = $1 AND expires_at < now()", [row.key_id]);
      return this.issue(row.key_id, q);
    });
    if (!answer) throw new OAuthError("invalid_grant");
    return answer;
  }

  private async issue(key: unknown, q: { query(sql: string, values: unknown[]): Promise<unknown> }) {
    const access = `mma_${randomToken()}`, refresh = `mmr_${randomToken()}`;
    await q.query(
      `INSERT INTO oauth_tokens (token_hash, key_id, kind, expires_at) VALUES ($1, $3, 'access', now() + make_interval(secs => $4)), ($2, $3, 'refresh', now() + make_interval(days => $5))`,
      [sha256(access), sha256(refresh), key, ACCESS_SECONDS, REFRESH_DAYS]);
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE };
  }
}

const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Exactly the registered address. Only a program on the owner's own computer may choose its port each time (RFC 8252). */
function same(registered: string, given: string) {
  if (registered === given) return true;
  const a = returnAddress(registered), b = returnAddress(given);
  if (!a || !b || a.protocol !== "http:") return false;
  a.port = b.port = "";
  return a.href === b.href;
}
