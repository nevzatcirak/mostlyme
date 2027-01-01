import { AIMessage } from "@langchain/core/messages";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/server/app.js";
import { calendarEntry } from "../src/server/invite.js";
import { Browser, GOOGLE_CLIENT, http, ScriptedModel, URL_, useWorld, w } from "./harness.js";

useWorld();
let mails: any[], fail: boolean;
beforeEach(() => {
  mails = []; fail = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
  const mailer = () => ({ async sendMail(m: any) { if (fail) throw new Error("no"); mails.push(m); } });
  w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, http, undefined, async ({ model }) => new ScriptedModel(model), { mailer, eager: true });
});

const DRAFT = { kind: "meeting", name: "Grace Hopper", time: "Tuesday afternoon", message: "A project" };
async function site({ mail = true } = {}) {
  const b = new Browser();
  b.open = true;
  await b.own();
  await b.put("/api/settings/assistant", { name: "Cirak", person: "Ada Lovelace", locale: "en", tone: "friendly" });
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: null, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  if (mail) await b.put("/api/notifications", { email: { enabled: true, host: "smtp.example.test", port: 587, user: "", from: "bot@me.example", to: "ada@me.example" } });
  mails.length = 0;
  return b;
}
let prompt = "";
const offers = () => { w.say = (_, m) => { prompt = m[0]!.text; return m.at(-1)!.type === "tool" ? "Please check it and press Send." : new AIMessage({ content: "", tool_calls: [{ name: "offer_request", args: DRAFT, id: `c${Math.random()}` }] }); }; };
async function chat(b: Browser) {
  const res = await b.post("/api/chat", { text: "I want to meet Ada", conversation: null });
  const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
  return { events, id: events[0].conversation as string };
}
const input = (conversation: string, over = {}) => ({ ...DRAFT, email: "grace@navy.example", conversation, locale: "en", ...over });
const settle = async () => { await w.api.notifier.idle(); await w.api.notifier.drain(); };

test("the assistant only offers a form; the visitor sends it, the owner hears of it and answers by mail", async () => {
  const owner = await site();
  offers();
  const visitor = new Browser();
  const { events, id } = await chat(visitor);
  expect(events).toContainEqual({ type: "request", draft: { ...DRAFT, email: "" } });
  expect(events.at(-1)).toEqual({ type: "done" });
  // Nothing reaches the owner from the model alone.
  expect(await owner.json("/api/requests")).toEqual([]);

  await settle(); mails.length = 0;
  expect(await (await visitor.post("/api/requests", input(id))).json()).toEqual([{ id: "1", kind: "meeting", time: "Tuesday afternoon", status: "new", reply: "", meeting: null }]);
  await settle();
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ to: "ada@me.example", subject: "Cirak: meeting request" });
  for (const part of ["Grace Hopper", "grace@navy.example", "Tuesday afternoon", "A project", "/admin#requests"]) expect(mails[0].text).toContain(part);
  expect(await owner.json("/api/status")).toMatchObject({ newRequests: 1 });
  expect(await visitor.json("/api/status")).toMatchObject({ newRequests: 0 });

  mails.length = 0;
  const meeting = { start: "2027-01-05T11:00:00Z", minutes: 45, place: "https://meet.example/x", zone: "Europe/Istanbul" };
  const [answered] = await (await owner.put("/api/requests/1", { status: "accepted", reply: "Looking forward to it.", meeting })).json() as any;
  expect(answered).toMatchObject({ status: "accepted", mail: "sent", meeting });
  expect(mails.map((m) => m.to)).toEqual(["grace@navy.example", "ada@me.example"]);
  expect(mails[0].subject).toBe("Your meeting request to Ada Lovelace");
  for (const part of ["Hello Grace Hopper", "Tuesday, January 5, 2027 at 2:00", "Europe/Istanbul", "45 minutes", "Looking forward to it."]) expect(mails[0].text).toContain(part);
  expect(JSON.stringify(mails[0])).not.toContain("ada@me.example");
  expect(mails[0].icalEvent.content).toContain("DTSTART:20270105T110000Z\r\nDTEND:20270105T114500Z");

  expect((await visitor.json("/api/chat")).requests).toMatchObject([{ status: "accepted", reply: "Looking forward to it.", meeting }]);
  await chat(visitor);
  expect((await owner.json("/api/audit")).map((e: any) => e.action)).toContain("request.answered");
});

test("the owner reads, closes and deletes requests, and the visitor gets no mail for it", async () => {
  const owner = await site();
  offers();
  const visitor = new Browser();
  const { id } = await chat(visitor);
  await visitor.post("/api/requests", input(id)); await visitor.post("/api/requests", input(id, { message: "Another" }));
  await settle(); mails.length = 0;
  const count = async () => (await owner.json("/api/status")).newRequests;
  expect([await count(), (await owner.json("/api/requests")).map((r: any) => [r.id, r.read])]).toEqual([2, [["2", false], ["1", false]]]);
  // Reading the newer one takes it off the badge. The older unread one is listed first and still waits for an answer.
  expect(await (await owner.put("/api/requests/2/seen", {})).json()).toMatchObject([{ id: "1", read: false }, { id: "2", read: true, status: "new" }]);
  expect(await count()).toBe(1);
  expect(await (await owner.put("/api/requests/2/closed", {})).json()).toMatchObject([{ id: "1" }, { id: "2", read: true, status: "done" }]);
  expect(await (await owner.del("/api/requests/2")).json()).toMatchObject([{ id: "1" }]);
  await settle(); expect(mails).toEqual([]);
  await owner.put("/api/requests/1", { status: "declined", reply: "Sorry" });
  mails.length = 0;
  await owner.put("/api/requests/1/closed", {});
  expect((await owner.json("/api/requests"))[0]).toMatchObject({ status: "declined", reply: "Sorry" });
  expect([mails, await count()]).toEqual([[], 0]);
  expect((await visitor.json("/api/chat")).requests).toHaveLength(1);
  for (const [method, path] of [["PUT", "/1/seen"], ["PUT", "/1/closed"], ["DELETE", "/1"]] as const) {
    expect((method === "PUT" ? await visitor.put(`/api/requests${path}`, {}) : await visitor.del(`/api/requests${path}`)).status).toBeGreaterThanOrEqual(401);
  }
  expect([(await owner.put("/api/requests/9/seen", {})).status, (await owner.put("/api/requests/9/closed", {})).status, (await owner.del("/api/requests/9")).status]).toEqual([404, 404, 404]);
});

test("a request needs a real address, its own conversation, and stays within a small number", async () => {
  const owner = await site();
  offers();
  const visitor = new Browser(), other = new Browser();
  const { id } = await chat(visitor);
  await chat(other);
  for (const over of [{ email: "nope" }, { email: "a@b.co, c@d.co" }, { email: "a@b.co\r\nBcc: c@d.co" }, { name: "" }, { message: " " }, { kind: "order" }]) {
    expect((await visitor.post("/api/requests", input(id, over))).status, JSON.stringify(over)).toBe(400);
  }
  expect((await other.post("/api/requests", input(id))).status).toBe(404);
  expect((await new Browser().post("/api/requests", input(id))).status).toBe(404);
  for (let i = 0; i < 3; i++) expect((await visitor.post("/api/requests", input(id))).status).toBe(200);
  expect(await visitor.post("/api/requests", input(id)).then((r) => r.json())).toEqual({ error: "request_limit" });

  for (const [method, path] of [["GET", "/api/requests"], ["PUT", "/api/requests/1"], ["GET", "/api/keys"], ["POST", "/api/keys"], ["DELETE", "/api/keys/1"]] as const) {
    expect((await visitor.go(path, { method, body: method === "GET" ? undefined : { status: "accepted", reply: "" } })).status, path).toBe(401);
  }
  await owner.put("/api/settings/sharing", { chat: true, mcp: false, requests: false, contact: "", contactVisibility: "hidden" });
  expect((await other.post("/api/requests", input(id))).status).toBe(404);
  w.say = (_, m) => { prompt = m[0]!.text; return "Hello."; };
  await chat(new Browser());
  expect(prompt).not.toContain("offer_request");
});

test("somebody who signed in with Google is not asked for an address", async () => {
  const owner = await site();
  await owner.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "x".repeat(12) });
  const visitor = new Browser();
  w.claims = { sub: "g-9", email: "grace@navy.example" };
  await visitor.login("google", true);
  offers();
  const { events } = await chat(visitor);
  expect(events.find((e) => e.type === "request").draft.email).toBe("grace@navy.example");
  // Names and addresses belong in the form, not in the chat with the model.
  expect(prompt).toContain("Never ask for their name, email address");
});

test("without a mail server, or when it fails, the answer is kept and the owner is told", async () => {
  const owner = await site({ mail: false });
  offers();
  const visitor = new Browser();
  const { id } = await chat(visitor);
  await visitor.post("/api/requests", input(id, { kind: "message", time: "" }));
  const answer = { status: "declined", reply: "Not this time." };
  expect((await (await owner.put("/api/requests/1", answer)).json() as any)[0]).toMatchObject({ status: "declined", mail: "off" });
  // A message has no meeting to agree on.
  expect((await owner.put("/api/requests/1", { status: "accepted", reply: "", meeting: { start: "2027-01-05T11:00:00Z", minutes: 30, place: "", zone: "UTC" } })).status).toBe(400);
  await owner.put("/api/notifications", { email: { enabled: false, host: "smtp.example.test", port: 587, user: "", from: "bot@me.example", to: "ada@me.example" } });
  fail = true;
  expect((await (await owner.put("/api/requests/1", answer)).json() as any)[0]).toMatchObject({ mail: "failed" });
  fail = false;
  expect((await (await owner.put("/api/requests/1", answer)).json() as any)[0]).toMatchObject({ mail: "sent" });
  expect(mails.at(-1)).toMatchObject({ to: "grace@navy.example", subject: "Your message to Ada Lovelace" });
  // It leaves with its conversation, also from the notification queue.
  await owner.go(`/api/conversations/${id}`, { method: "DELETE" });
  expect(await owner.json("/api/requests")).toEqual([]);
  expect(await w.db.query("SELECT 1 FROM notify_events WHERE kind = 'request'")).toEqual([]);
});

test("text from a visitor cannot add lines to a calendar entry", () => {
  const r = { id: "7", kind: "meeting" as const, name: "Eve\r\nATTENDEE:mailto:x@y.z", email: "eve@x.example", locale: "tr" as const, person: "Ada, L; \\", assistant: "Cirak",
    answer: { status: "accepted" as const, reply: "ş".repeat(120), meeting: { start: "2027-01-05T11:00:00Z", minutes: 30, place: "a;b", zone: "UTC" } } };
  const ics = calendarEntry(r, "bot@me.example", "me.example", new Date(0))!;
  const lines = ics.split("\r\n");
  expect(lines.filter((l) => l.startsWith("ATTENDEE"))).toHaveLength(1);
  expect(ics).toContain("SUMMARY:Ada\\, L\\; \\\\ ve Eve");
  expect(lines.every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  expect(ics.replace(/\r\n /g, "")).toContain(`DESCRIPTION:${"ş".repeat(120)}`);
});

async function connect(key?: string) {
  const client = new Client({ name: "test", version: "1" });
  const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  await client.connect(new StreamableHTTPClientTransport(new URL(`${URL_}/mcp`), { fetch: async (u, i) => w.api.app.request(String(u), i as RequestInit), requestInit: { headers } }));
  return { names: async () => (await client.listTools()).tools.map((x) => x.name), call: async (name: string, args = {}) => JSON.parse(((await client.callTool({ name, arguments: args })) as any).content[0].text) };
}

test("a key opens everything over MCP, no key only what is public, and a wrong key nothing", async () => {
  const owner = await site();
  const skills = [["Go", "public"], ["Rust", "invited"], ["Cobol", "hidden"], ["Perl", null]] as const;
  w.answer = () => skills.map(([object]) => ({ subject: "OWNER", relation: "knows", object, object_type: "skill", confidence: 1, quote: `Skill ${object}` }));
  await w.api.knowledge.addDocument("cv", skills.map(([s]) => `Skill ${s}`).join("\n"), "ada");
  await w.api.knowledge.idle();
  const k = await owner.json("/api/knowledge");
  for (const [skill, visibility] of skills) if (visibility) await owner.post("/api/knowledge/review", { decision: "approve", visibility, ids: k.facts.filter((f: any) => f.object === skill).map((f: any) => f.id) });
  offers();
  const visitor = new Browser();
  const { id } = await chat(visitor);
  await visitor.post("/api/requests", input(id));

  const { key } = await (await owner.post("/api/keys", { label: "Laptop" })).json() as any;
  expect(key).toMatch(/^mme_[\w-]{43}$/);
  expect(JSON.stringify([await owner.json("/api/keys"), await owner.json("/api/audit"), await w.db.query("SELECT * FROM access_keys")])).not.toContain(key.slice(4));

  // Works although public MCP is off, which stays closed for everybody else.
  const mine = await connect(key);
  expect((await mine.call("get_profile")).skills.map((f: any) => f.object)).toEqual(["Go", "Rust", "Cobol"]);
  expect(await mine.call("list_requests", { open: true })).toMatchObject([{ name: "Grace Hopper", email: "grace@navy.example", status: "new" }]);
  expect((await mine.call("list_conversations")).items).toHaveLength(1);
  expect((await mine.call("read_conversation", { id })).thread[0].content).toBe("I want to meet Ada");
  expect(await mine.call("answer_request", { id: "1", status: "declined", reply: "Sorry" })).toEqual({ ok: true, mail: "sent" });
  expect((await owner.json("/api/audit"))[0]).toMatchObject({ actor: "MCP: Laptop", action: "request.answered" });
  expect(await mine.call("list_sources")).toMatchObject({ sources: [{ kind: "document" }], refreshable: [], waiting: expect.any(Number) });
  expect(await mine.call("refresh_sources")).toEqual([]);
  await expect(connect()).rejects.toThrow();

  await owner.put("/api/settings/sharing", { chat: true, mcp: true, contact: "", contactVisibility: "hidden" });
  const open = await connect();
  expect(await open.names()).not.toEqual(expect.arrayContaining([expect.stringMatching(/list_requests|refresh_sources|list_sources/)]));
  expect((await open.call("get_profile")).skills.map((f: any) => f.object)).toEqual(["Go"]);
  const raw = (authorization: string) => w.api.app.request(`${URL_}/mcp`, { method: "POST", headers: { authorization, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  for (const bad of ["Bearer mme_" + "x".repeat(43), "Bearer", "Basic abc", ""]) expect((await raw(bad)).status, bad).toBe(401);
  expect((await raw(`Bearer ${key}`)).status).toBe(200);
  await owner.go(`/api/keys/${(await owner.json("/api/keys"))[0].id}`, { method: "DELETE" });
  expect((await raw(`Bearer ${key}`)).status).toBe(401);
});
