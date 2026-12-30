import { generateKeyPairSync } from "node:crypto";
import { beforeEach, expect, test } from "vitest";
import { createApp } from "../src/server/app.js";
import { sha256, Vault } from "../src/server/crypto.js";
import { openDb, type Db } from "../src/server/db.js";

const URL_ = "https://me.example";
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const GOOGLE_CLIENT = "123-abc.apps.googleusercontent.com";

let db: Db, api: ReturnType<typeof createApp>, calls: { url: string; init: RequestInit }[];
let gh: { user: { id: number; login: string }; installations: any[]; repos: any[] };
let claims: Record<string, unknown>;
let during: (url: string) => unknown;

const http: typeof fetch = async (input, init = {}) => {
  const url = String(input);
  calls.push({ url, init });
  await during(url);
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  if (url.includes("/conversions")) return json({ client_id: "Iv1", client_secret: "gh-secret", pem, slug: "cirak-x", owner: { id: 7 } });
  if (url.endsWith("/login/oauth/access_token")) return json({ access_token: "ghu_x" });
  if (url === "https://api.github.com/user") return json(gh.user);
  if (url.includes("/access_tokens")) return json({ token: "ghs_x" });
  if (url.includes("/app/installations?")) return json(gh.installations);
  if (url.includes("/installation/repositories?")) return json({ repositories: gh.repos });
  if (url === "https://oauth2.googleapis.com/token") return json({ id_token: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s` });
  if (url.endsWith("/models?limit=1000")) return json({ data: [{ id: "m2" }, { id: "m1" }] });
  return json({}, 401);
};

class Browser {
  jar = new Map<string, string>();
  async go(path: string, init: { method?: string; body?: unknown; origin?: string | null } = {}) {
    const headers: Record<string, string> = { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (init.origin !== null) headers.origin = init.origin ?? URL_;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const res = await api.app.request(URL_ + path, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";"); const i = pair!.indexOf("=");
      if (/max-age=0/i.test(c)) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
    return res;
  }
  put = (path: string, body: unknown) => this.go(path, { method: "PUT", body });
  post = (path: string, body: unknown = {}) => this.go(path, { method: "POST", body });
  async json(path: string) { return (await this.go(path)).json() as Promise<any>; }
  async unlock() { return this.post("/api/setup/unlock", { code: (await api.auth.issueSetupCode())! }); }
  async createApp() {
    const { action } = await (await this.post("/api/setup/github/manifest", { organizations: false })).json() as any;
    return this.go(`/api/setup/github/callback?code=c&state=${new URL(action).searchParams.get("state")}`);
  }
  async login(provider: "github" | "google") {
    const to = new URL((await this.go(`/api/auth/${provider}/start`)).headers.get("location")!, URL_);
    if (provider === "google") claims = { iss: "https://accounts.google.com", aud: GOOGLE_CLIENT, sub: "g-1", email: "a@b.co", exp: Date.now() / 1000 + 60, nonce: to.searchParams.get("nonce"), ...claims };
    return this.go(`/api/auth/${provider}/callback?code=c&state=${to.searchParams.get("state")}`);
  }
  async own() { await this.unlock(); await this.createApp(); await this.login("github"); return this; }
}

beforeEach(async () => {
  calls = []; claims = {}; during = () => {};
  gh = { user: { id: 7, login: "ada" }, installations: [], repos: [] };
  db = await openDb("");
  api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, db, http);
  return () => db.close();
});

test("setup with GitHub: unlock, create the App, sign in, own the instance", async () => {
  const b = new Browser();
  expect((await b.json("/api/status"))).toMatchObject({ claimed: false, session: "none", assistant: { name: "Cirak" } });
  expect((await b.unlock()).status).toBe(200);
  expect((await b.put("/api/settings/assistant", { name: "Jeeves", locale: "tr", tone: "playful" })).status).toBe(200);
  expect((await b.createApp()).headers.get("location")).toBe("/");
  expect((await b.login("github")).headers.get("location")).toBe("/");
  expect(await b.json("/api/status")).toMatchObject({ claimed: true, session: "owner", owner: { label: "ada", provider: "github" }, logins: ["github"], assistant: { name: "Jeeves" } });
});

test("setup with Google needs no GitHub App, and GitHub can be connected later", async () => {
  const b = new Browser();
  await b.unlock();
  expect((await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" })).status).toBe(200);
  expect((await b.login("google")).headers.get("location")).toBe("/");
  expect(await b.json("/api/status")).toMatchObject({ session: "owner", owner: { label: "a@b.co", provider: "google" }, githubApp: null, logins: ["google"] });
  await b.createApp();
  gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }, { id: 2, account: { id: 8, login: "stranger" } }];
  gh.repos = [{ id: 10, full_name: "ada/x", private: false, html_url: "https://github.com/ada/x" }];
  const { installations, repos } = await (await b.post("/api/repos/sync")).json() as any;
  expect(installations.map((i: any) => [i.account, i.trusted])).toEqual([["ada", true], ["stranger", false]]);
  expect(repos).toHaveLength(1);
  // The App also allows GitHub sign-in, but that identity does not own the instance.
  expect((await new Browser().login("github")).headers.get("location")).toBe("/?error=not_owner");
});

test.each([["nonce", "other"], ["aud", "other"], ["iss", "https://evil.example"], ["exp", 1], ["sub", ""]])("Google token with a wrong %s is refused", async (key, value) => {
  const b = new Browser();
  await b.unlock();
  await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" });
  claims = { [key]: value };
  expect((await b.login("google")).headers.get("location")).toBe("/?error=login_failed");
  expect(await api.auth.owner()).toBeNull();
});

test("nobody can claim an instance without the setup code", async () => {
  const b = new Browser();
  await b.unlock(); await b.createApp();
  const stranger = new Browser();
  expect((await stranger.go("/api/auth/github/start")).headers.get("location")).toBe("/?error=setup_required");
  expect((await stranger.post("/api/setup/unlock", { code: "guess" })).status).toBe(403);
  expect((await stranger.post("/api/setup/github/manifest", { organizations: false })).status).toBe(401);
  expect(await api.auth.owner()).toBeNull();
});

test("wrong guesses do not lock the owner out of setup", async () => {
  const b = new Browser();
  for (let i = 0; i < 20; i++) expect((await b.post("/api/setup/unlock", { code: "no" })).status).toBe(403);
  expect((await b.unlock()).status).toBe(200);
});

test("setup access ends with the claim, also for an unlock or change already under way", async () => {
  const late = new Browser(), slow = new Browser();
  const { token } = await api.auth.createSession("setup");
  await slow.unlock();
  // Ownership is claimed while GitHub is still answering the other browser.
  during = (url) => (url.includes("/conversions") ? api.auth.claim({ provider: "github", subject: "7", label: "ada" }) : undefined);
  expect((await slow.createApp()).headers.get("location")).toBe("/?error=not_allowed");
  expect(await db.query("SELECT * FROM github_app")).toHaveLength(0);
  expect(await db.query("SELECT * FROM secrets")).toHaveLength(0);
  late.jar.set("__Host-owm", (await api.auth.createSession("setup")).token);
  expect((await late.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" })).status).toBe(401);
  expect(await api.auth.session(token)).toBeNull();
});

test("once owned: the setup code and other setup sessions stop working, and only the same account gets in", async () => {
  const other = new Browser();
  await other.unlock();
  const b = await new Browser().own();
  expect((await other.put("/api/settings/assistant", { name: "Hi", locale: "en", tone: "friendly" })).status).toBe(401);
  expect(await api.auth.issueSetupCode()).toBeNull();
  // A reused username with a different account id is a different person.
  gh.user = { id: 99, login: "ada" };
  expect((await new Browser().login("github")).headers.get("location")).toBe("/?error=not_owner");
  // A renamed account is still the owner.
  gh.user = { id: 7, login: "ada-l" };
  expect((await b.login("github")).headers.get("location")).toBe("/");
  expect((await b.json("/api/status")).owner.label).toBe("ada-l");
});

test("only one of two simultaneous claims wins", async () => {
  const results = await Promise.all(["1", "2"].map((subject) => api.auth.claim({ provider: "github", subject, label: subject })));
  expect(results.filter(Boolean)).toHaveLength(1);
});

test("a callback works once, and only in the browser that started it", async () => {
  const b = await new Browser().own();
  const state = new URL((await b.go("/api/auth/github/start")).headers.get("location")!).searchParams.get("state");
  const path = `/api/auth/github/callback?code=c&state=${state}`;
  expect((await new Browser().go(path)).headers.get("location")).toBe("/?error=login_failed");
  const saved = new Map(b.jar);
  expect((await b.go(path)).headers.get("location")).toBe("/");
  b.jar = saved;
  expect((await b.go(path)).headers.get("location")).toBe("/?error=login_failed");
});

test("PKCE verifier sent to GitHub matches the challenge", async () => {
  const b = await new Browser().own();
  const to = new URL((await b.go("/api/auth/github/start")).headers.get("location")!);
  await b.go(`/api/auth/github/callback?code=c&state=${to.searchParams.get("state")}`);
  const sent = JSON.parse(calls.filter((c) => c.url.endsWith("access_token")).at(-1)!.init.body as string);
  expect(sha256(sent.code_verifier)).toBe(to.searchParams.get("code_challenge"));
});

test("changes from other origins are refused", async () => {
  const b = await new Browser().own();
  for (const origin of ["https://evil.example", null]) {
    expect((await b.go("/api/settings/onboarding", { method: "PUT", body: { done: true }, origin })).status).toBe(403);
  }
});

test("every owner endpoint refuses visitors and setup sessions", async () => {
  const visitor = new Browser(), setup = new Browser();
  await setup.unlock();
  for (const path of ["/api/settings/rules", "/api/settings/models", "/api/settings/limits", "/api/providers", "/api/providers/openai/models", "/api/repos", "/api/audit"]) {
    expect((await visitor.go(path)).status, path).toBe(401);
    expect((await setup.go(path)).status, path).toBe(403);
  }
});

test("signing out ends the session on the server", async () => {
  const b = await new Browser().own();
  const saved = new Map(b.jar);
  await b.post("/api/auth/logout");
  b.jar = saved;
  expect((await b.go("/api/audit")).status).toBe(401);
});

test("API keys are encrypted, never returned, and dropped when the address changes", async () => {
  const b = await new Browser().own();
  const res = await b.put("/api/providers/anthropic", { apiKey: "sk-very-secret" });
  expect(await res.text()).not.toContain("sk-very-secret");
  expect(JSON.stringify(await db.query("SELECT * FROM secrets"))).not.toContain("sk-very-secret");
  expect(JSON.stringify(await b.json("/api/audit"))).not.toContain("sk-very-secret");
  expect(await b.json("/api/providers/anthropic/models")).toEqual(["m1", "m2"]);
  expect((calls.at(-1)!.init.headers as any)["x-api-key"]).toBe("sk-very-secret");

  await b.put("/api/providers/custom", { baseUrl: "https://a.example/v1", apiKey: "k-for-a" });
  const moved = await (await b.put("/api/providers/custom", { baseUrl: "https://b.example/v1/" })).json() as any[];
  expect(moved.find((p) => p.id === "custom")).toEqual({ id: "custom", baseUrl: "https://b.example/v1", hasKey: false });
  expect((await b.put("/api/providers/openai", { baseUrl: "https://b.example" })).status).toBe(400);
  expect((await b.put("/api/providers/custom", { baseUrl: "http://169.254.169.254/" })).status).toBe(400);
});

test("a sealed secret only opens under its own name and key", () => {
  const vault = new Vault("a".repeat(32));
  const sealed = vault.seal("one", "hello");
  expect(vault.open("one", sealed)).toBe("hello");
  expect(() => vault.open("two", sealed)).toThrow();
  expect(() => new Vault("b".repeat(32)).open("one", sealed)).toThrow();
});

test("repositories start hidden, keep the owner's choice, and leave when GitHub stops sharing them", async () => {
  const b = await new Browser().own();
  gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }, { id: 2, account: { id: 8, login: "acme" } }];
  gh.repos = [{ id: 10, full_name: "ada/x", private: false, html_url: "u" }, { id: 11, full_name: "ada/y", private: false, html_url: "u" }];
  const sync = async () => (await (await b.post("/api/repos/sync")).json() as any);
  expect((await sync()).repos.map((r: any) => r.visibility)).toEqual(["hidden", "hidden"]);
  expect((await b.put("/api/repos/10", { visibility: "public" })).status).toBe(200);
  expect((await sync()).repos[0].visibility).toBe("public");
  // Going private withdraws it until the owner decides again.
  gh.repos[0].private = true;
  expect((await sync()).repos[0].visibility).toBe("hidden");
  gh.repos = [gh.repos[1]];
  expect((await sync()).repos).toHaveLength(1);
  // An untrusted account is listed but never read.
  expect(calls.some((c) => c.url.includes("/installations/2/access_tokens"))).toBe(false);
  await b.put("/api/installations/2", { trusted: true });
  expect(calls.some((c) => c.url.includes("/installations/2/access_tokens"))).toBe(true);
  gh.installations = [];
  expect(await sync()).toEqual({ installations: [], repos: [] });
});

test("bad settings are rejected and unknown API paths are JSON 404s", async () => {
  const b = await new Browser().own();
  expect((await b.put("/api/settings/limits", { dailyTokens: -1, dailyMessagesPerVisitor: 1, modelCallsPerTurn: 1 })).status).toBe(400);
  expect((await b.put("/api/settings/assistant", { name: " ", locale: "en", tone: "friendly" })).status).toBe(400);
  expect((await b.go("/api/nope")).status).toBe(404);
});

test("an organization can be let go, and a sync under way does not bring it back", async () => {
  const b = await new Browser().own();
  gh.installations = [{ id: 1, account: { id: 7, login: "zed" } }, { id: 2, account: { id: 8, login: "acme" } }];
  await b.post("/api/repos/sync");
  gh.repos = [{ id: 20, full_name: "acme/x", private: false, html_url: "u" }];
  const trusted = await (await b.put("/api/installations/2", { trusted: true })).json() as any;
  // "acme" sorts first, yet the App's owner is still told apart.
  expect(trusted.installations.map((i: any) => [i.account, i.trusted, i.owner])).toEqual([["acme", true, false], ["zed", true, true]]);
  await db.query("DELETE FROM repos");
  during = async (url) => { if (url.includes("/installations/2/access_tokens")) { during = () => {}; await b.put("/api/installations/2", { trusted: false }); } };
  await b.post("/api/repos/sync");
  expect(await db.query("SELECT * FROM repos WHERE installation_id = 2")).toHaveLength(0);
});

test("simultaneous saves keep each key with its own address", async () => {
  const b = await new Browser().own();
  const save = (x: string) => b.put("/api/providers/custom", { baseUrl: `https://${x}.example/v1`, apiKey: `key-${x}` });
  for (let i = 0; i < 5; i++) {
    await Promise.all([save("a"), save("b")]);
    await b.go("/api/providers/custom/models");
    const { url, init } = calls.at(-1)!;
    expect((init.headers as any).authorization).toBe(`Bearer key-${new URL(url).hostname[0]}`);
  }
});
