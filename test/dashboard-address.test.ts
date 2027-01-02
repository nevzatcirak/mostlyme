import { expect, test } from "vitest";
import { createApp } from "../src/server/app.js";
import { loadEnv } from "../src/server/env.js";
import { Browser, http, ScriptedModel, URL_, useWorld, w } from "./harness.js";

const ADMIN = "http://localhost:3001";
useWorld();

/** Asks the app as its public port or as the dashboard's own port does. */
class Split extends Browser {
  constructor(private dashboard: boolean) { super(); }
  override async go(path: string, init: { method?: string; body?: unknown; origin?: string | null } = {}) {
    const base = this.dashboard ? ADMIN : URL_;
    const real = w.api.app.request;
    w.api.app.request = ((url: string, options: RequestInit) => real.call(w.api.app, url.replace(URL_, base), options, this.dashboard ? { dashboard: true } : {})) as typeof real;
    try { return await super.go(path, { ...init, origin: init.origin === undefined ? base : init.origin }); } finally { w.api.app.request = real; }
  }
}
const split = () => { w.api = createApp({ publicUrl: URL_, adminUrl: ADMIN, secret: "x".repeat(32) }, w.db, http, undefined, async ({ model }) => new ScriptedModel(model)); };

test("with its own address, the dashboard does not exist on the public one", async () => {
  split();
  const owner = await new Split(true).own();
  expect((await owner.go("/api/knowledge")).status).toBe(200);
  expect((await owner.go("/")).headers.get("location")).toBe("/admin");

  const outside = new Split(false);
  // Even with the owner's cookies, under the names the public address uses.
  for (const [name, value] of owner.jar) outside.jar.set(name.replace(/^mostlyme/, "__Host-mostlyme"), value);
  for (const path of ["/admin", "/admin/x", "/api/knowledge", "/api/settings/models", "/api/providers", "/api/conversations", "/api/invites", "/api/audit", "/api/repos", "/api/notifications"]) {
    expect((await outside.go(path)).status, path).toBe(404);
  }
  for (const path of ["/api/setup/unlock", "/api/setup/github/manifest", "/api/auth/logout", "/api/invites"]) expect((await outside.post(path)).status, path).toBe(404);
  expect((await outside.go("/api/auth/github/start")).status).toBe(404);
  expect(await outside.json("/api/status")).toMatchObject({ dashboard: false, session: "none", owner: null, githubApp: null, publicUrl: URL_ });
});

test("a request cannot claim to come from the dashboard's port", async () => {
  split();
  await new Split(true).own();
  const res = await w.api.app.request(`${ADMIN}/api/knowledge`, { headers: { host: "localhost:3001", "x-forwarded-host": "localhost:3001", dashboard: "true" } }, {});
  expect(res.status).toBe(404);
});

test("visitors sign in on the public address, the owner on the dashboard's, each with its own way back", async () => {
  split();
  const owner = new Split(true);
  owner.open = true;
  await owner.unlock();
  const { manifest } = await (await owner.post("/api/setup/github/manifest", { open: true })).json() as any;
  expect(JSON.parse(manifest)).toMatchObject({
    url: URL_, redirect_url: `${ADMIN}/api/setup/github/callback`, setup_url: `${ADMIN}/admin?installed=1`,
    callback_urls: [`${URL_}/api/auth/github/callback`, `${ADMIN}/api/auth/github/callback`],
  });
  await owner.createApp();
  const mine = new URL((await owner.go("/api/auth/github/start")).headers.get("location")!);
  expect(mine.searchParams.get("redirect_uri")).toBe(`${ADMIN}/api/auth/github/callback`);
  expect((await owner.login("github")).headers.get("location")).toBe("/admin");

  const visitor = new Split(false);
  const theirs = new URL((await visitor.go("/api/auth/github/start?visitor")).headers.get("location")!);
  expect(theirs.searchParams.get("redirect_uri")).toBe(`${URL_}/api/auth/github/callback`);
  expect((await visitor.login("github", true)).headers.get("location")).toBe("/");
  expect((await visitor.json("/api/status")).visitor).toMatchObject({ access: "known", label: "ada" });
  // The owner's own sign-in, finished on the public address, gives nothing.
  const started = new URL((await owner.go("/api/auth/github/start")).headers.get("location")!).searchParams.get("state")!;
  visitor.jar.set("__Host-mostlyme_state", started);
  expect((await visitor.go(`/api/auth/github/callback?code=c&state=${started}`)).headers.get("location")).toBe("/?error=login_failed");
  expect(visitor.jar.has("__Host-mostlyme")).toBe(false);
});

test("an app asks at the public address, and the owner agrees on the dashboard's", async () => {
  split();
  const owner = await new Split(true).own(), outside = new Split(false);
  const meta = await outside.json("/.well-known/oauth-authorization-server");
  expect(meta).toMatchObject({ issuer: URL_, authorization_endpoint: `${ADMIN}/oauth/authorize`, token_endpoint: `${URL_}/oauth/token` });
  const { client_id } = await (await outside.post("/oauth/register", { client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/cb"] })).json() as any;
  const path = `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: "https://chatgpt.com/cb", code_challenge: "c".repeat(43), code_challenge_method: "S256" })}`;
  expect((await outside.go(path)).status).toBe(404);
  const request = (await owner.go(path)).headers.get("location")!.split("#connect/")[1]!;
  expect((await outside.post("/api/connect", { request, allow: true })).status).toBe(404);
  expect((await (await owner.post("/api/connect", { request, allow: true })).json() as any).location).toMatch(/^https:\/\/chatgpt\.com\/cb\?code=[\w-]{43}&iss=/);
});

test("each address accepts changes only from its own pages", async () => {
  split();
  const owner = await new Split(true).own();
  expect((await owner.go("/api/settings/onboarding", { method: "PUT", body: { done: true }, origin: URL_ })).status).toBe(403);
  expect((await new Split(false).go("/api/invites/redeem", { method: "POST", body: { token: "x" }, origin: ADMIN })).status).toBe(403);
});

test("a visitor's failed sign-in leads back to the assistant, the owner's to the dashboard", async () => {
  const b = new Browser();
  b.open = true;
  await b.own();
  const visitor = new Browser();
  await visitor.go("/api/auth/github/start?visitor");
  expect((await visitor.go("/api/auth/github/callback?error=access_denied")).headers.get("location")).toBe("/?error=login_failed");
  await visitor.go("/api/auth/github/start");
  expect((await visitor.go("/api/auth/github/callback?error=access_denied")).headers.get("location")).toBe("/admin?error=login_failed");
});

test("the dashboard's address and port are checked at the start", () => {
  const env = (extra: object) => loadEnv({ MOSTLYME_SECRET: "x".repeat(32), PUBLIC_URL: "https://me.example", ...extra });
  expect(env({})).toMatchObject({ adminUrl: undefined, adminPort: undefined });
  expect(env({ ADMIN_URL: "http://localhost:3001" })).toMatchObject({ adminUrl: "http://localhost:3001", adminPort: 3001 });
  expect(() => env({ ADMIN_URL: "https://me.example" })).toThrow(/differ/);
  expect(() => env({ ADMIN_URL: "http://localhost:3001/x" })).toThrow(/path/);
  expect(() => env({ ADMIN_URL: "http://localhost:3001", ADMIN_PORT: "3000" })).toThrow(/other than PORT/);
});
