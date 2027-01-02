import { expect, test } from "vitest";
import { sha256, Vault } from "../src/server/crypto.js";
import { Browser, GOOGLE_CLIENT, useWorld, w } from "./harness.js";

useWorld();

test("setup with GitHub: unlock, create the App, sign in, own the instance", async () => {
  const b = new Browser();
  expect((await b.json("/api/status"))).toMatchObject({ claimed: false, session: "none", assistant: { name: "Mostly Me" } });
  expect((await b.unlock()).status).toBe(200);
  expect((await b.put("/api/settings/assistant", { name: "Jeeves", locale: "tr", tone: "playful" })).status).toBe(200);
  expect((await b.createApp()).headers.get("location")).toBe("/admin");
  expect((await b.login("github")).headers.get("location")).toBe("/admin");
  expect(await b.json("/api/status")).toMatchObject({ claimed: true, session: "owner", owner: { label: "ada", provider: "github" }, logins: ["github"], assistant: { name: "Jeeves" } });
});

test("an App that was renamed at GitHub is found again", async () => {
  const b = await new Browser().own();
  await b.post("/api/repos/sync");
  expect((await b.json("/api/status")).githubApp).toEqual({ slug: "cirak-x" });
  w.gh.slug = "talk-with-me";
  expect((await (await b.post("/api/repos/sync")).json() as any).slug).toBe("talk-with-me");
  expect((await b.json("/api/repos")).slug).toBe("talk-with-me");
  w.gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }];
  await b.post("/api/repos/sync");
  expect((await (await b.put("/api/installations/1", { trusted: true })).json() as any).slug).toBe("talk-with-me");
  expect((await b.json("/api/status")).githubApp).toEqual({ slug: "talk-with-me" });
});

test("setup with Google needs no GitHub App, and GitHub can be connected later", async () => {
  const b = new Browser();
  await b.unlock();
  expect((await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" })).status).toBe(200);
  expect((await b.login("google")).headers.get("location")).toBe("/admin");
  expect(await b.json("/api/status")).toMatchObject({ session: "owner", owner: { label: "a@b.co", provider: "google" }, githubApp: null, logins: ["google"] });
  await b.createApp();
  w.gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }, { id: 2, account: { id: 8, login: "stranger" } }];
  w.gh.repos = [{ id: 10, full_name: "ada/x", private: false, html_url: "https://github.com/ada/x" }];
  const { installations, repos } = await (await b.post("/api/repos/sync")).json() as any;
  expect(installations.map((i: any) => [i.account, i.trusted])).toEqual([["ada", true], ["stranger", false]]);
  expect(repos).toHaveLength(1);
  // The App also allows GitHub sign-in, but that identity does not own the instance.
  expect((await new Browser().login("github")).headers.get("location")).toBe("/admin?error=not_owner");
});

test.each([["nonce", "other"], ["aud", "other"], ["iss", "https://evil.example"], ["exp", 1], ["sub", ""]])("Google token with a wrong %s is refused", async (key, value) => {
  const b = new Browser();
  await b.unlock();
  await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" });
  w.claims = { [key]: value };
  expect((await b.login("google")).headers.get("location")).toBe("/admin?error=login_failed");
  expect(await w.api.auth.owner()).toBeNull();
});

test("nobody can claim an instance without the setup code", async () => {
  const b = new Browser();
  await b.unlock(); await b.createApp();
  const stranger = new Browser();
  expect((await stranger.go("/api/auth/github/start")).headers.get("location")).toBe("/admin?error=setup_required");
  expect((await stranger.post("/api/setup/unlock", { code: "guess" })).status).toBe(403);
  expect((await stranger.post("/api/setup/github/manifest", { open: false })).status).toBe(401);
  expect(await w.api.auth.owner()).toBeNull();
});

test("wrong guesses do not lock the owner out of setup", async () => {
  const b = new Browser();
  for (let i = 0; i < 20; i++) expect((await b.post("/api/setup/unlock", { code: "no" })).status).toBe(403);
  expect((await b.unlock()).status).toBe(200);
});

test("setup access ends with the claim, also for an unlock or change already under way", async () => {
  const late = new Browser(), slow = new Browser();
  const { token } = await w.api.auth.createSession("setup");
  await slow.unlock();
  // Ownership is claimed while GitHub is still answering the other browser.
  w.during = (url) => (url.includes("/conversions") ? w.api.auth.claim({ provider: "github", subject: "7", label: "ada" }) : undefined);
  expect((await slow.createApp()).headers.get("location")).toBe("/admin?error=not_allowed");
  expect(await w.db.query("SELECT * FROM github_app")).toHaveLength(0);
  expect(await w.db.query("SELECT * FROM secrets")).toHaveLength(0);
  late.jar.set("__Host-mostlyme", (await w.api.auth.createSession("setup")).token);
  expect((await late.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" })).status).toBe(401);
  expect(await w.api.auth.session(token)).toBeNull();
});

test("once owned: the setup code and other setup sessions stop working, and only the same account gets in", async () => {
  const other = new Browser();
  await other.unlock();
  const b = await new Browser().own();
  expect((await other.put("/api/settings/assistant", { name: "Hi", locale: "en", tone: "friendly" })).status).toBe(401);
  expect(await w.api.auth.issueSetupCode()).toBeNull();
  // A reused username with a different account id is a different person.
  w.gh.user = { id: 99, login: "ada" };
  expect((await new Browser().login("github")).headers.get("location")).toBe("/admin?error=not_owner");
  // A renamed account is still the owner.
  w.gh.user = { id: 7, login: "ada-l" };
  expect((await b.login("github")).headers.get("location")).toBe("/admin");
  expect((await b.json("/api/status")).owner.label).toBe("ada-l");
});

test("only one of two simultaneous claims wins", async () => {
  const results = await Promise.all(["1", "2"].map((subject) => w.api.auth.claim({ provider: "github", subject, label: subject })));
  expect(results.filter(Boolean)).toHaveLength(1);
});

test("a callback works once, and only in the browser that started it", async () => {
  const b = await new Browser().own();
  const state = new URL((await b.go("/api/auth/github/start")).headers.get("location")!).searchParams.get("state");
  const path = `/api/auth/github/callback?code=c&state=${state}`;
  expect((await new Browser().go(path)).headers.get("location")).toBe("/admin?error=login_failed");
  const saved = new Map(b.jar);
  expect((await b.go(path)).headers.get("location")).toBe("/admin");
  b.jar = saved;
  expect((await b.go(path)).headers.get("location")).toBe("/admin?error=login_failed");
});

test("PKCE verifier sent to GitHub matches the challenge", async () => {
  const b = await new Browser().own();
  const to = new URL((await b.go("/api/auth/github/start")).headers.get("location")!);
  await b.go(`/api/auth/github/callback?code=c&state=${to.searchParams.get("state")}`);
  const sent = JSON.parse(w.calls.filter((c) => c.url.endsWith("access_token")).at(-1)!.init.body as string);
  expect(sha256(sent.code_verifier)).toBe(to.searchParams.get("code_challenge"));
});

test("changes from other origins are refused", async () => {
  const b = await new Browser().own();
  for (const origin of ["https://evil.example", null]) {
    expect((await b.go("/api/settings/onboarding", { method: "PUT", body: { done: true }, origin })).status).toBe(403);
  }
});

/** What works without being the owner. Anything not named here has to refuse, so a new route without a guard fails this test. */
const OPEN = ["GET /api/health", "GET /api/status", "GET /api/chat", "POST /api/chat", "POST /api/requests", "POST /api/invites/redeem", "POST /api/visitor/leave", "POST /api/auth/logout",
  "GET /api/auth/github/start", "GET /api/auth/github/callback", "GET /api/auth/google/start", "GET /api/auth/google/callback", "POST /api/setup/unlock", "GET /api/setup/github/callback"];
/** What a setup session may do as well, which only exists until somebody owns the instance. */
const SETUP = ["POST /api/setup/github/manifest", "PUT /api/setup/google", "GET /api/settings/assistant", "PUT /api/settings/assistant"];
const guarded = () => [...new Set(w.api.app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api/")).map((r) => `${r.method} ${r.path}`))].filter((r) => !OPEN.includes(r));
const knock = async (b: Browser, route: string) => {
  const [method, path] = route.split(" ") as [string, string];
  return (await b.go(path.replace(/:\w+/g, "1"), { method, body: method === "GET" ? undefined : {} })).status;
};

test("every route refuses everybody but the owner, unless it is named as open", async () => {
  const setup = new Browser(), owner = new Browser();
  await setup.unlock();
  const routes = guarded();
  // Registered for every method: middleware and the two doors outside this list, MCP with its own keys, the connecting of apps and the answer for unknown addresses.
  expect([...new Set(w.api.app.routes.filter((r) => r.method === "ALL").map((r) => r.path))].sort()).toEqual(["/*", "/.well-known/*", "/api/*", "/mcp", "/mcp/owner", "/oauth/register", "/oauth/token"]);
  expect(routes.length).toBeGreaterThan(50);
  for (const route of routes.filter((r) => !SETUP.includes(r))) expect(await knock(setup, route), `setup: ${route}`).toBe(403);

  owner.open = true;
  await owner.own();
  // The code is spent, and so is the session that it opened.
  for (const route of routes) expect(await knock(setup, route), `old setup: ${route}`).toBe(401);

  await owner.put("/api/settings/sharing", { ...(await owner.json("/api/settings/sharing")), chat: true });
  const stranger = new Browser(), known = new Browser(), invited = new Browser(), forged = new Browser();
  w.gh.user = { id: 8, login: "ada" }; // Somebody else who took the owner's old name.
  await known.login("github", true);
  expect((await known.json("/api/status")).visitor.access).toBe("known");
  const { url } = await (await owner.post("/api/invites", { label: "Acme", days: 7 })).json() as any;
  await invited.post("/api/invites/redeem", { token: url.split("#invite=")[1] });
  expect((await invited.json("/api/status")).visitor.access).toBe("invited");
  // A visitor's token under the name of the owner's cookie.
  const token = [...known.jar.values()].at(-1)!;
  for (const name of owner.jar.keys()) forged.jar.set(name, token);
  for (const [who, b] of Object.entries({ stranger, known, invited, forged })) {
    for (const route of routes) expect(await knock(b, route), `${who}: ${route}`).toBe(401);
  }
  // Trying the owner's door with that account opens nothing either, and the owner can see it.
  expect((await known.login("github")).headers.get("location")).toContain("not_owner");
  expect(await knock(known, "GET /api/audit")).toBe(401);
  expect(JSON.stringify(await owner.json("/api/audit"))).toContain("login.refused");
}, 60_000);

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
  expect(JSON.stringify(await w.db.query("SELECT * FROM secrets"))).not.toContain("sk-very-secret");
  expect(JSON.stringify(await b.json("/api/audit"))).not.toContain("sk-very-secret");
  expect(await b.json("/api/providers/anthropic/models")).toEqual(["m1", "m2"]);
  expect((w.calls.at(-1)!.init.headers as any)["x-api-key"]).toBe("sk-very-secret");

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
  w.gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }, { id: 2, account: { id: 8, login: "acme" } }];
  w.gh.repos = [{ id: 10, full_name: "ada/x", private: false, html_url: "u" }, { id: 11, full_name: "ada/y", private: false, html_url: "u" }];
  const sync = async () => (await (await b.post("/api/repos/sync")).json() as any);
  expect((await sync()).repos.map((r: any) => r.visibility)).toEqual(["hidden", "hidden"]);
  expect((await b.put("/api/repos/10", { visibility: "public" })).status).toBe(200);
  expect((await sync()).repos[0].visibility).toBe("public");
  // Going private withdraws it until the owner decides again.
  w.gh.repos[0].private = true;
  expect((await sync()).repos[0].visibility).toBe("hidden");
  w.gh.repos = [w.gh.repos[1]];
  expect((await sync()).repos).toHaveLength(1);
  // An untrusted account is listed but never read.
  expect(w.calls.some((c) => c.url.includes("/installations/2/access_tokens"))).toBe(false);
  await b.put("/api/installations/2", { trusted: true });
  expect(w.calls.some((c) => c.url.includes("/installations/2/access_tokens"))).toBe(true);
  w.gh.installations = [];
  expect(await sync()).toMatchObject({ installations: [], repos: [], slug: "cirak-x" });
});

test("bad settings are rejected and unknown API paths are JSON 404s", async () => {
  const b = await new Browser().own();
  expect((await b.put("/api/settings/limits", { dailyTokens: -1, dailyMessagesPerVisitor: 1, modelCallsPerTurn: 1 })).status).toBe(400);
  expect((await b.put("/api/settings/assistant", { name: " ", locale: "en", tone: "friendly" })).status).toBe(400);
  expect((await b.go("/api/nope")).status).toBe(404);
});

test("an organization can be let go, and a sync under way does not bring it back", async () => {
  const b = await new Browser().own();
  w.gh.installations = [{ id: 1, account: { id: 7, login: "zed" } }, { id: 2, account: { id: 8, login: "acme" } }];
  await b.post("/api/repos/sync");
  w.gh.repos = [{ id: 20, full_name: "acme/x", private: false, html_url: "u" }];
  const trusted = await (await b.put("/api/installations/2", { trusted: true })).json() as any;
  // "acme" sorts first, yet the App's owner is still told apart.
  expect(trusted.installations.map((i: any) => [i.account, i.trusted, i.owner])).toEqual([["acme", true, false], ["zed", true, true]]);
  await w.db.query("DELETE FROM repos");
  w.during = async (url) => { if (url.includes("/installations/2/access_tokens")) { w.during = () => {}; await b.put("/api/installations/2", { trusted: false }); } };
  await b.post("/api/repos/sync");
  expect(await w.db.query("SELECT * FROM repos WHERE installation_id = 2")).toHaveLength(0);
});

test("simultaneous saves keep each key with its own address", async () => {
  const b = await new Browser().own();
  const save = (x: string) => b.put("/api/providers/custom", { baseUrl: `https://${x}.example/v1`, apiKey: `key-${x}` });
  for (let i = 0; i < 5; i++) {
    await Promise.all([save("a"), save("b")]);
    await b.go("/api/providers/custom/models");
    const { url, init } = w.calls.at(-1)!;
    expect((init.headers as any).authorization).toBe(`Bearer key-${new URL(url).hostname[0]}`);
  }
});

test("a model is refused until its provider is connected", async () => {
  const b = await new Browser().own();
  const save = async (provider: string) => (await b.put("/api/settings/models", { main: { provider, model: "m" }, fast: null, fallback: null })).json();
  expect(await save("custom")).toEqual({ error: "provider_url_missing" });
  expect(await save("anthropic")).toEqual({ error: "provider_key_missing" });
  expect((await b.json("/api/settings/models")).main).toBeNull();
  await b.put("/api/providers/custom", { baseUrl: "https://models.example/v1", apiKey: "k" });
  expect(await save("custom")).toMatchObject({ main: { provider: "custom" } });
});

test("lists keep the newest first past nine entries, page by page", async () => {
  const b = await new Browser().own();
  for (let i = 0; i < 60; i++) await w.api.store.audit("t", `n${i}`);
  const first = await b.json("/api/audit"), second = await b.json(`/api/audit?before=${first.at(-1).id}`);
  const ids = [...first, ...second].map((e: any) => Number(e.id));
  expect(ids).toEqual([...ids].sort((x, y) => y - x));
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.at(-1)).toBe(1);
  for (let i = 0; i < 11; i++) await b.post("/api/invites", { label: `i${i}`, days: 1 });
  expect((await b.json("/api/invites")).map((i: any) => i.label)).toEqual(Array.from({ length: 11 }, (_, i) => `i${10 - i}`));
});
