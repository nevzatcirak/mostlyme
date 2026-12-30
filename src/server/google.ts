import type { Identity } from "./auth.js";
import { sha256 } from "./crypto.js";
import { Problem } from "./problem.js";
import type { Actor, Store } from "./store.js";

/** Sign in with Google (OpenID Connect, authorization code flow with PKCE). */
export class Google {
  constructor(private store: Store, private http: typeof fetch) {}

  async clientId() {
    const [row] = await this.store.db.query("SELECT client_id FROM google_client");
    return (row?.client_id as string | undefined) ?? null;
  }
  async save(clientId: string, clientSecret: string, actor: Actor) {
    await this.store.db.tx(async (q) => {
      await this.store.authorize(actor, q);
      await q.query("INSERT INTO google_client (id, client_id) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET client_id = excluded.client_id", [clientId]);
      await this.store.setSecret("google.client_secret", clientSecret, q);
      await this.store.audit(actor.label, "google.login_configured", {}, q);
    });
  }

  private redirectUri = (base: string) => `${base}/api/auth/google/callback`;
  private nonce = (verifier: string) => sha256(`nonce:${verifier}`);

  async authorizeUrl(state: string, verifier: string, base: string) {
    const clientId = await this.clientId();
    if (!clientId) throw new Problem(409, "google_missing");
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: this.redirectUri(base), response_type: "code", scope: "openid email",
      state, nonce: this.nonce(verifier), code_challenge: sha256(verifier), code_challenge_method: "S256", prompt: "select_account",
    }).toString();
    return url.toString();
  }

  async identify(code: string, verifier: string, base: string): Promise<Identity> {
    const clientId = await this.clientId();
    if (!clientId) throw new Problem(409, "google_missing");
    let body: any;
    try {
      const res = await this.http("https://oauth2.googleapis.com/token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId,
          client_secret: (await this.store.secret("google.client_secret"))!, redirect_uri: this.redirectUri(base),
        }).toString(),
      });
      body = res.ok ? await res.json() : null;
    } catch {
      body = null;
    }
    // The token comes straight from Google over TLS, so OpenID Connect Core 3.1.3.7
    // lets TLS stand in for the signature check. The claims still have to match.
    const claims = decode(body?.id_token);
    const valid = claims
      && (claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com")
      && claims.aud === clientId && claims.nonce === this.nonce(verifier)
      && typeof claims.exp === "number" && claims.exp * 1000 > Date.now()
      && typeof claims.sub === "string" && claims.sub;
    if (!valid) throw new Problem(400, "login_failed");
    return { provider: "google", subject: claims.sub, label: typeof claims.email === "string" ? claims.email : "Google account" };
  }
}

function decode(token: unknown): Record<string, any> | null {
  try { return JSON.parse(Buffer.from(String(token).split(".")[1]!, "base64url").toString("utf8")); } catch { return null; }
}
