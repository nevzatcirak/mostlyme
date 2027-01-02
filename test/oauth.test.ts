import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import { sha256 } from "../src/server/crypto.js";
import { Browser, URL_, useWorld, w } from "./harness.js";

useWorld();
const BACK = "https://chatgpt.com/connector_platform_oauth_redirect", VERIFIER = "v".repeat(50);
const outside = (path: string, init: RequestInit = {}) => w.api.app.request(URL_ + path, init);
const register = async (body: object) => outside("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const client = async (redirect_uris = [BACK], client_name = "ChatGPT") => (await (await register({ client_name, redirect_uris })).json() as any).client_id as string;
const ask = (client_id: string, more: Record<string, string> = {}) => `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: BACK, state: "s1", code_challenge: sha256(VERIFIER), code_challenge_method: "S256", resource: `${URL_}/mcp`, scope: "owner", ...more })}`;
const where = async (b: Browser, path: string) => (await b.go(path)).headers.get("location")!;
const request = async (b: Browser, path: string) => (await where(b, path)).split("#connect/")[1]!;
const token = async (form: Record<string, string>) => { const res = await outside("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() }); return { status: res.status, ...(await res.json() as any) }; };
const mcp = (bearer?: string, path = "/mcp") => outside(path, { method: "POST", headers: { ...(bearer && { authorization: `Bearer ${bearer}` }), "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
const code = async (b: Browser, id: string) => new URL((await (await b.post("/api/connect", { request: await request(b, ask(id)), allow: true })).json() as any).location).searchParams.get("code")!;
const grant = (client_id: string, c: string, more = {}) => token({ grant_type: "authorization_code", client_id, code: c, redirect_uri: BACK, code_verifier: VERIFIER, resource: `${URL_}/mcp`, ...more });

test("an app finds its way from a refused call to the owner's tools", async () => {
  const owner = await new Browser().own();
  const refused = await mcp();
  expect(refused.status).toBe(401);
  const at = /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate")!)![1]!;
  const resource = await (await outside(at.slice(URL_.length))).json() as any;
  expect(resource).toMatchObject({ resource: `${URL_}/mcp`, authorization_servers: [URL_] });
  const server = await (await outside("/.well-known/oauth-authorization-server")).json() as any;
  expect(server).toMatchObject({ issuer: URL_, code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true });

  const id = await client();
  const waiting = await request(owner, ask(id));
  expect(await (await owner.post("/api/connect/look", { request: waiting })).json()).toEqual({ name: "ChatGPT", host: "chatgpt.com", local: false, known: true });
  const back = new URL((await (await owner.post("/api/connect", { request: waiting, allow: true })).json() as any).location);
  expect(back.origin + back.pathname).toBe(BACK);
  expect(Object.fromEntries(back.searchParams)).toEqual({ code: expect.any(String), state: "s1", iss: URL_ });
  const got = await grant(id, back.searchParams.get("code")!);
  expect(got).toMatchObject({ status: 200, token_type: "Bearer", expires_in: 3600, scope: "owner" });

  const c = new Client({ name: "t", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${URL_}/mcp`), { fetch: async (u, i) => w.api.app.request(String(u), i as RequestInit), requestInit: { headers: { authorization: `Bearer ${got.access_token}` } } }));
  expect((await c.listTools()).tools.map((t) => t.name)).toContain("list_requests");
  expect((await owner.json("/api/keys"))[0]).toMatchObject({ label: "ChatGPT", app: true, lastUsedAt: expect.any(String) });
  const stored = JSON.stringify([await w.db.query("SELECT * FROM oauth_tokens"), await w.db.query("SELECT * FROM access_keys"), await owner.json("/api/audit")]);
  for (const secret of [got.access_token, got.refresh_token]) expect(stored).not.toContain(secret.slice(4));

  await owner.go(`/api/keys/${(await owner.json("/api/keys"))[0].id}`, { method: "DELETE" });
  expect((await mcp(got.access_token)).status).toBe(401);
  expect(await token({ grant_type: "refresh_token", client_id: id, refresh_token: got.refresh_token })).toMatchObject({ status: 400, error: "invalid_grant" });
});

test("the owner's address asks for a sign-in also while the public one is open", async () => {
  const owner = await new Browser().own();
  await owner.put("/api/settings/sharing", { chat: true, mcp: true, contact: "", contactVisibility: "hidden" });
  expect((await mcp()).status).toBe(200);
  const refused = await mcp(undefined, "/mcp/owner");
  expect(refused.status).toBe(401);
  const at = /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate")!)![1]!;
  const { resource } = await (await outside(at.slice(URL_.length))).json() as any;
  expect(resource).toBe(`${URL_}/mcp/owner`);
  const id = await client();
  const waiting = await request(owner, ask(id, { resource, state: "界".repeat(600) }));
  expect(waiting.length).toBeLessThan(8000);
  const { location } = await (await owner.post("/api/connect", { request: waiting, allow: true })).json() as any;
  const got = await grant(id, new URL(location).searchParams.get("code")!, { resource });
  expect((await mcp(got.access_token, "/mcp/owner")).status).toBe(200);
});

test("nobody but the owner can agree, and saying no gives nothing", async () => {
  const owner = new Browser(); owner.open = true; await owner.own();
  const id = await client(), stranger = new Browser();
  const waiting = await request(stranger, ask(id));
  w.gh.user = { id: 8, login: "eve" };
  await stranger.login("github", true);
  for (const path of ["/api/connect", "/api/connect/look"]) expect((await stranger.post(path, { request: waiting, allow: true })).status).toBe(401);
  expect((await owner.go("/api/connect", { method: "POST", body: { request: waiting, allow: true }, origin: "https://evil.example" })).status).toBe(403);
  const no = new URL((await (await owner.post("/api/connect", { request: waiting, allow: false })).json() as any).location);
  expect(Object.fromEntries(no.searchParams)).toEqual({ error: "access_denied", state: "s1", iss: URL_ });
  expect(await w.db.query("SELECT 1 FROM oauth_codes")).toEqual([]);
  expect((await owner.post("/api/connect", { request: `${waiting}x`, allow: true })).status).toBe(400);
});

test("people are never sent to an address that the app did not register", async () => {
  const b = await new Browser().own();
  for (const bad of [[], ["http://chatgpt.com/x"], ["javascript:alert(1)"], ["https://a.example/#x"], ["https://u:p@a.example/"], ["app://x"], Array(6).fill(BACK)]) expect((await register({ redirect_uris: bad })).status, String(bad)).toBe(400);
  const id = await client();
  expect(await where(b, ask(id, { redirect_uri: "https://evil.example/" }))).toBe("/admin?error=connect_invalid");
  expect(await where(b, ask(id, { redirect_uri: `${BACK}/../x` }))).toBe("/admin?error=connect_invalid");
  expect(await where(b, ask("made-up"))).toBe("/admin?error=connect_invalid");
  for (const [more, error] of [[{ code_challenge_method: "plain" }, "invalid_request"], [{ response_type: "token" }, "unsupported_response_type"], [{ resource: "https://other.example/mcp" }, "invalid_target"], [{ scope: "admin" }, "invalid_scope"]] as const) {
    const to = new URL(await where(b, ask(id, more)));
    expect([to.hostname, to.searchParams.get("error"), to.searchParams.get("iss")]).toEqual(["chatgpt.com", error, URL_]);
  }
  // A faulty request does not lead to an unknown site.
  const unknown = await client(["https://evil.example/"]);
  expect(await where(b, ask(unknown, { redirect_uri: "https://evil.example/", response_type: "x" }))).toBe("/admin?error=connect_invalid");
  expect(await where(b, ask(id, { state: "界".repeat(700) }))).toContain("error=invalid_request");
  // A program on this computer may pick its port, anybody else is named as unknown.
  const local = await client(["http://127.0.0.1:1000/cb"], "Tool");
  expect(await (await b.post("/api/connect/look", { request: await request(b, ask(local, { redirect_uri: "http://127.0.0.1:2000/cb" })) })).json()).toMatchObject({ local: true, known: true });
  const odd = await client(["https://chatgpt.com.evil.example/"]);
  expect(await (await b.post("/api/connect/look", { request: await request(b, ask(odd, { redirect_uri: "https://chatgpt.com.evil.example/" })) })).json()).toMatchObject({ host: "chatgpt.com.evil.example", known: false });
});

test("a code works once, for its own app and with its own secret", async () => {
  const b = await new Browser().own();
  const id = await client(), other = await client();
  for (const more of [{ code_verifier: "w".repeat(50) }, { client_id: other }, { redirect_uri: "https://chatgpt.com/x" }]) {
    const c = await code(b, id);
    expect(await grant(id, c, more)).toMatchObject({ status: 400, error: "invalid_grant" });
    expect(await grant(id, c)).toMatchObject({ status: 400 });
  }
  const c = await code(b, id);
  const answers = await Promise.all([grant(id, c), grant(id, c)]);
  expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
  const late = await code(b, id);
  await w.db.query("UPDATE oauth_codes SET expires_at = now() - interval '1 second'");
  expect((await grant(id, late)).status).toBe(400);
  const broken = await outside("/oauth/token", { method: "POST", headers: { "content-type": "multipart/form-data" }, body: "x" });
  expect([broken.status, await broken.json()]).toEqual([400, { error: "invalid_request" }]);
  expect(await token({ grant_type: "password", client_id: id })).toMatchObject({ error: "unsupported_grant_type" });
  expect(await token({ grant_type: "refresh_token", client_id: "x" })).toMatchObject({ status: 401, error: "invalid_client" });
});

test("access runs out and is renewed, and a copied token ends it", async () => {
  const b = await new Browser().own();
  const id = await client();
  const first = await grant(id, await code(b, id));
  await w.db.query("UPDATE oauth_tokens SET expires_at = now() - interval '1 second' WHERE kind = 'access'");
  expect((await mcp(first.access_token)).status).toBe(401);
  // A refresh token does not open the tools itself.
  expect((await mcp(first.refresh_token)).status).toBe(401);
  const renew = (refresh_token: string, client_id = id) => token({ grant_type: "refresh_token", client_id, refresh_token });
  expect((await renew(first.refresh_token, await client())).status).toBe(400);
  const second = await renew(first.refresh_token);
  expect((await mcp(second.access_token)).status).toBe(200);
  // Asked twice at once, both answers work.
  const twin = await renew(first.refresh_token);
  expect((await mcp(twin.access_token)).status).toBe(200);
  await w.db.query("UPDATE oauth_tokens SET used_at = now() - interval '5 minutes' WHERE used_at IS NOT NULL");
  expect((await renew(first.refresh_token)).status).toBe(400);
  expect((await mcp(second.access_token)).status).toBe(401);
  expect(await b.json("/api/keys")).toEqual([]);
  expect((await b.json("/api/audit"))[0]).toMatchObject({ action: "app.cut_off" });
});
