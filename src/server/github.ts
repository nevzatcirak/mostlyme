import type { Installation, Repo, Visibility } from "../shared/schema.js";
import { randomToken, sha256, signAppJwt } from "./crypto.js";
import type { Identity } from "./auth.js";
import type { Queryable } from "./db.js";
import { Problem } from "./problem.js";
import type { Actor, Store } from "./store.js";

type Fetch = typeof fetch;
const API = "https://api.github.com";

export class GitHub {
  constructor(private store: Store, private publicUrl: string, private http: Fetch, private adminUrl = publicUrl) {}

  // --- The App that belongs to this instance ---

  manifest(name: string, open: boolean) {
    return {
      name: `${name.normalize("NFKD").replace(/[^\w -]/g, "").trim().slice(0, 20) || "assistant"}-${randomToken(4).replace(/[^a-zA-Z0-9]/g, "x")}`,
      url: this.publicUrl,
      description: "Private connection for a self-hosted MostlyMe assistant.",
      redirect_url: `${this.adminUrl}/api/setup/github/callback`,
      callback_urls: [...new Set([this.publicUrl, this.adminUrl])].map((base) => `${base}/api/auth/github/callback`),
      setup_url: `${this.adminUrl}/admin?installed=1`,
      // A private App can only be installed on its owner's account. Installations
      // on any other account stay untrusted until the owner approves them.
      public: open,
      default_permissions: { contents: "read", metadata: "read" },
      default_events: [],
    };
  }

  async convertManifest(code: string, open: boolean, actor: Actor) {
    const app = await this.json(`${API}/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST" });
    if (!app.client_id || !app.client_secret || !app.pem || !app.slug || !app.owner?.id) throw new Problem(502, "github_failed");
    await this.store.db.tx(async (q) => {
      await this.store.authorize(actor, q);
      await q.query(
        `INSERT INTO github_app (id, client_id, slug, account_id, public) VALUES (1, $1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET client_id = excluded.client_id, slug = excluded.slug, account_id = excluded.account_id, public = excluded.public`,
        [app.client_id, app.slug, app.owner.id, open]);
      await this.store.setSecret("github.client_secret", app.client_secret, q);
      await this.store.setSecret("github.private_key", app.pem, q);
      await this.store.audit(actor.label, "github.app_created", { slug: app.slug }, q);
    });
  }

  async app() {
    const [row] = await this.store.db.query("SELECT client_id, slug, account_id::text, public FROM github_app");
    return row ? { clientId: row.client_id as string, slug: row.slug as string, accountId: row.account_id as string, open: row.public as boolean } : null;
  }
  private async needApp() {
    const app = await this.app();
    if (!app) throw new Problem(409, "github_app_missing");
    return app;
  }

  // --- Sign-in. The user token is used once, to read who signed in, and is not stored ---

  async authorizeUrl(state: string, verifier: string, base: string) {
    const { clientId } = await this.needApp();
    const url = new URL("https://github.com/login/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: clientId, state, redirect_uri: `${base}/api/auth/github/callback`,
      code_challenge: sha256(verifier), code_challenge_method: "S256",
    }).toString();
    return url.toString();
  }

  async identify(code: string, verifier: string, base: string): Promise<Identity> {
    const { clientId } = await this.needApp();
    const token = await this.json("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: clientId, client_secret: await this.store.secret("github.client_secret"),
        code, code_verifier: verifier, redirect_uri: `${base}/api/auth/github/callback`,
      }),
    });
    if (!token.access_token) throw new Problem(400, "login_failed");
    const user = await this.json(`${API}/user`, { headers: { authorization: `Bearer ${token.access_token}` } });
    if (!Number.isSafeInteger(user.id) || typeof user.login !== "string") throw new Problem(502, "github_failed");
    return { provider: "github", subject: String(user.id), label: user.login };
  }

  // --- Repositories ---

  /**
   * Mirrors what GitHub lets the App see. New repositories start hidden, and
   * repositories that are no longer shared are removed here too. Only the account
   * that owns the App is trusted without asking.
   */
  async sync() {
    const { clientId, accountId } = await this.needApp();
    const jwt = signAppJwt(clientId, (await this.store.secret("github.private_key"))!);
    const asApp = { authorization: `Bearer ${jwt}` };
    const found = (await this.pages(`${API}/app/installations`, asApp, (b) => b)).filter((i) => !i.suspended_at);
    // Renaming the App at GitHub changes its address. The repositories matter more, so a failure here is no failure.
    const slug = await this.json(`${API}/app`, { headers: asApp }).then((app) => app?.slug ?? null, () => null);

    const db = this.store.db;
    if (typeof slug === "string" && /^[\w-]{1,100}$/.test(slug)) await db.query("UPDATE github_app SET slug = $1 WHERE client_id = $2", [slug, clientId]);
    await db.tx(async (q) => {
      await q.query("DELETE FROM installations WHERE NOT (id = ANY($1::bigint[]))", [found.map((i) => i.id)]);
      for (const i of found) {
        await q.query(
          `INSERT INTO installations (id, account_id, account_login, trusted) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET account_login = excluded.account_login`,
          [i.id, i.account.id, i.account.login, String(i.account.id) === accountId]);
      }
    });

    // Trust can be withdrawn while this runs, so check it before asking GitHub and again before saving.
    const trusted = async (id: string, q: Queryable = db, lock = "") =>
      (await q.query(`SELECT 1 FROM installations WHERE id = $1 AND trusted ${lock}`, [id])).length > 0;
    for (const { id } of await db.query("SELECT id::text FROM installations WHERE trusted")) {
      if (!(await trusted(id))) continue;
      const { token } = await this.json(`${API}/app/installations/${id}/access_tokens`, { method: "POST", headers: asApp });
      const repos = await this.pages(`${API}/installation/repositories`, { authorization: `Bearer ${token}` }, (b) => b.repositories);
      await db.tx(async (q) => {
        if (!(await trusted(id, q, "FOR UPDATE"))) return;
        await q.query("DELETE FROM repos WHERE installation_id = $1 AND NOT (id = ANY($2::bigint[]))", [id, repos.map((r) => r.id)]);
        for (const r of repos) {
          await q.query(
            `INSERT INTO repos (id, installation_id, full_name, description, private, url) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (id) DO UPDATE SET installation_id = excluded.installation_id, full_name = excluded.full_name,
               description = excluded.description, url = excluded.url, private = excluded.private,
               visibility = CASE WHEN excluded.private AND NOT repos.private THEN 'hidden' ELSE repos.visibility END`,
            [r.id, id, r.full_name, r.description ?? null, r.private, r.html_url]);
        }
      });
    }
  }

  /** Reads one repository the owner has made visible. Hidden ones are never read. */
  async read(id: string) {
    const [repo] = await this.store.db.query(
      `SELECT r.full_name, r.installation_id::text, i.account_id = a.account_id AS mine
       FROM repos r JOIN installations i ON i.id = r.installation_id AND i.trusted CROSS JOIN github_app a
       WHERE r.id = $1 AND r.visibility <> 'hidden'`, [id]);
    if (!repo) throw new Problem(409, "repo_hidden");
    const { clientId } = await this.needApp();
    const asApp = { authorization: `Bearer ${signAppJwt(clientId, (await this.store.secret("github.private_key"))!)}` };
    const { token } = await this.json(`${API}/app/installations/${repo.installation_id}/access_tokens`, { method: "POST", headers: asApp });
    const headers = { authorization: `Bearer ${token}` };
    const base = `${API}/repos/${repo.full_name.split("/").map(encodeURIComponent).join("/")}`;
    const [info, languages, readme] = await Promise.all([
      this.json(base, { headers }), this.json(`${base}/languages`, { headers }),
      this.request(`${base}/readme`, { headers: { ...headers, accept: "application/vnd.github.raw+json" } }, true),
    ]);
    return {
      name: String(info.name), url: String(info.html_url), description: info.description ? String(info.description) : null,
      topics: ((info.topics ?? []) as unknown[]).map(String), languages: Object.keys(languages), fork: !!info.fork, mine: !!repo.mine,
      readme: readme.ok ? await readme.text() : "",
    };
  }

  async list(): Promise<{ installations: Installation[]; repos: Repo[] }> {
    const installations = await this.store.db.query<Installation>(
      `SELECT i.id::text, i.account_login AS account, i.trusted, coalesce(i.account_id = a.account_id, false) AS owner
       FROM installations i LEFT JOIN github_app a ON true ORDER BY lower(i.account_login)`);
    const repos = await this.store.db.query<Repo>(
      `SELECT r.id::text, r.full_name AS "fullName", r.description, r.private, r.url, r.visibility
       FROM repos r JOIN installations i ON i.id = r.installation_id AND i.trusted ORDER BY lower(r.full_name)`);
    return { installations, repos };
  }
  async setTrusted(id: string, trusted: boolean) {
    return this.store.db.tx(async (q) => {
      const rows = await q.query("UPDATE installations SET trusted = $2 WHERE id = $1 RETURNING account_login", [id, trusted]);
      if (!rows[0]) throw new Problem(404, "not_found");
      if (!trusted) await q.query("DELETE FROM repos WHERE installation_id = $1", [id]);
      return rows[0].account_login as string;
    });
  }
  async setVisibility(id: string, visibility: Visibility) {
    const rows = await this.store.db.query("UPDATE repos SET visibility = $2 WHERE id = $1 RETURNING full_name", [id, visibility]);
    if (!rows[0]) throw new Problem(404, "not_found");
    return rows[0].full_name as string;
  }

  // --- HTTP ---

  private async request(url: string, init: RequestInit = {}, missingOk = false) {
    let res: Response;
    try {
      res = await this.http(url, {
        ...init, redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { accept: "application/json", "user-agent": "mostlyme", ...init.headers },
      });
    } catch {
      throw new Problem(502, "github_failed");
    }
    if (!res.ok && !(missingOk && res.status === 404)) throw new Problem(502, "github_failed", `GitHub answered ${res.status}`);
    return res;
  }
  private async json(url: string, init?: RequestInit): Promise<any> {
    return (await this.request(url, init)).json();
  }
  private async pages(url: string, headers: Record<string, string>, pick: (body: any) => any[]) {
    const all: any[] = [];
    for (let page = 1; ; page++) {
      const items = pick(await this.json(`${url}?per_page=100&page=${page}`, { headers }));
      all.push(...items);
      if (items.length < 100) return all;
    }
  }
}
