import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { expect, test } from "vitest";
import { Citations } from "../src/server/agent.js";
import { Rules, type ChatEvent, type Statement, type Visibility } from "../src/shared/schema.js";
import { isPrivate } from "../src/server/extract.js";
import { messages } from "../src/web/i18n.js";
import { Reader } from "../src/server/reader.js";
import { Browser, GOOGLE_CLIENT, useWorld, w } from "./harness.js";

useWorld();

const call = (name: string, args = {}) => new AIMessage({ content: "", tool_calls: [{ name, args, id: `c${Math.random()}` }] });
const last = (m: BaseMessage[]) => m.at(-1)!;
/** Looks something up, then answers with what `then` makes of the result. */
const research = (name: string, args: object, then: (result: any) => string) => (_: string, m: BaseMessage[]) =>
  last(m).type === "tool" ? then(JSON.parse(last(m).text)) : call(name, args);

async function site({ fast = false, fallback = false, limits = {} } = {}) {
  const b = new Browser();
  b.open = true;
  await b.own();
  const ref = (model: string) => ({ provider: "anthropic", model });
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: ref("main"), fast: fast ? ref("fast") : null, fallback: fallback ? ref("backup") : null });
  await b.put("/api/settings/limits", { dailyTokens: 100_000, dailyMessagesPerVisitor: 30, modelCallsPerTurn: 6, ...limits });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  const skills: [string, Visibility][] = [["Go", "public"], ["Rust", "known"], ["Haskell", "invited"], ["Cobol", "hidden"]];
  w.answer = () => skills.map(([object]) => ({ subject: "OWNER", relation: "knows", object, object_type: "skill", confidence: 1, quote: `Skill ${object}` }));
  await w.api.knowledge.addDocument("cv", skills.map(([s]) => `Skill ${s}`).join("\n"), "ada");
  await w.api.knowledge.idle();
  const k = await b.json("/api/knowledge");
  for (const [skill, visibility] of skills) {
    await b.post("/api/knowledge/review", { decision: "approve", visibility, ids: k.facts.filter((f: any) => f.object === skill).map((f: any) => f.id) });
  }
  await b.put(`/api/knowledge/entities/${k.entities.find((e: any) => e.owner).id}`, { visibility: "public" });
  return b;
}
async function ask(b: Browser, text = "What do they know?", conversation: string | null = null) {
  const res = await b.post("/api/chat", { text, conversation });
  if (res.status !== 200) return { status: res.status, error: ((await res.json()) as any).error, events: [], text: "", facts: [], id: "" };
  const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent);
  return {
    status: 200, events, error: events.find((e) => e.type === "error")?.error,
    text: events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join(""),
    facts: events.flatMap((e) => (e.type === "facts" ? e.facts : [])), id: events.flatMap((e) => (e.type === "start" ? [e.conversation] : []))[0]!,
  };
}
const list = research("get_profile", {}, (p) => p.skills.map((f: Statement) => `${f.object} [${f.id}]`).join(", "));

test("an answer is streamed, looks things up, and carries only citations the model was given", async () => {
  await site();
  w.say = research("get_profile", {}, (p) => `Knows ${p.skills[0].object} [${p.skills[0].id}] and flying [f99999].`);
  const { events, text, facts } = await ask(new Browser());
  expect(events.filter((e) => e.type === "text").length).toBeGreaterThan(2);
  expect(events).toContainEqual({ type: "looking", tool: "get_profile" });
  expect(text).toBe(`Knows Go [${facts[0]!.id}] and flying.`);
  expect(facts).toMatchObject([{ object: "Go", evidence: { basis: "self_declared" } }]);
  expect(events.at(-1)).toEqual({ type: "done" });
});

test("everyone, signed-in visitors and invited people each see their own share", async () => {
  const owner = await site();
  w.say = list;
  const seen = async (b: Browser) => (await ask(b)).facts.map((f) => f.object);
  expect(await seen(new Browser())).toEqual(["Go"]);

  const known = new Browser();
  w.gh.user = { id: 55, login: "grace" };
  await known.login("github", true);
  expect((await known.json("/api/status"))).toMatchObject({ session: "none", visitor: { access: "known", label: "grace" } });
  expect(await seen(known)).toEqual(["Go", "Rust"]);
  expect((await known.go("/api/knowledge")).status).toBe(401);

  const { url } = await (await owner.post("/api/invites", { label: "Acme", days: 7 })).json() as any;
  const invited = new Browser();
  expect((await invited.post("/api/invites/redeem", { token: "guess" })).status).toBe(404);
  await invited.post("/api/invites/redeem", { token: url.split("#invite=")[1] });
  const first = await ask(invited);
  expect(first.facts.map((f) => f.object)).toEqual(["Go", "Rust", "Haskell"]);
  // Withdrawing works at once, and the old conversation is not carried on with less access.
  const [invite] = await owner.json("/api/invites");
  await owner.go(`/api/invites/${invite.id}`, { method: "DELETE" });
  expect((await ask(invited, "More?", first.id)).error).toBe("conversation_closed");
  expect(await invited.json("/api/chat")).toBeNull();
  expect(await seen(invited)).toEqual(["Go"]);
});

test("the GitHub sign-in is offered to visitors only when the App allows it", async () => {
  const b = await new Browser().own();
  expect((await b.json("/api/status")).visitor.logins).toEqual([]);
  await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" });
  expect((await new Browser().json("/api/status")).visitor.logins).toEqual(["google"]);
});

test("the small model answers from its card, and hands over what it cannot", async () => {
  await site({ fast: true });
  const asked: string[] = [];
  w.say = (model, m, o) => { asked.push(model); return model === "fast" ? "Hi there." : list(model, m); };
  expect((await ask(new Browser(), "Hello")).text).toBe("Hi there.");
  expect(asked).toEqual(["fast"]);
  asked.length = 0;
  w.say = (model, m) => { asked.push(model); return model === "fast" ? "HANDOVER" : list(model, m); };
  const answer = await ask(new Browser());
  expect(answer.text).toMatch(/^Go \[f\d+\]$/);
  expect(asked).toEqual(["fast", "main", "main"]);
  // A small model that is down is not a reason to fail.
  w.say = (model, m) => { if (model === "fast") throw new Error("down"); return list(model, m); };
  expect((await ask(new Browser())).text).toMatch(/^Go/);
});

test("the backup steps in when the main model fails, but never after the first words", async () => {
  await site({ fallback: true });
  w.say = (model) => { if (model === "main") throw new Error("down"); return "From the backup."; };
  expect((await ask(new Browser())).text).toBe("From the backup.");
  w.say = () => { throw new Error("all down"); };
  expect(await ask(new Browser())).toMatchObject({ status: 200, error: "answer_failed", text: "" });
});

test("model calls per answer are limited, and the last one has to answer", async () => {
  await site({ limits: { modelCallsPerTurn: 3 } });
  let calls = 0;
  w.say = (_, __, options) => { calls++; return options.tool_choice === "none" ? "That is all I found." : call("search_facts", { query: "x" }); };
  expect((await ask(new Browser())).text).toBe("That is all I found.");
  expect(calls).toBe(3);
});

test("messages per visitor and tokens per day are limited", async () => {
  const owner = await site({ limits: { dailyMessagesPerVisitor: 2 } });
  const b = new Browser();
  const { id } = await ask(b);
  await ask(b, "again", id);
  expect(await ask(b, "again", id)).toMatchObject({ status: 429, error: "message_limit" });
  // Dropping the cookie does not buy unlimited messages from one address.
  let sent = 3;
  while ((await ask(new Browser())).status === 200) sent++;
  expect(sent).toBeLessThanOrEqual(11);
  // Being turned away leaves nothing behind.
  const rows = async () => (await w.db.query("SELECT 1 FROM visitors")).length;
  const before = await rows();
  expect((await ask(new Browser())).status).toBe(429);
  expect(await rows()).toBe(before);
  await owner.put("/api/settings/limits", { dailyTokens: 1000, dailyMessagesPerVisitor: 1000, modelCallsPerTurn: 6 });
  for (let i = 0; i < 12; i++) await ask(new Browser());
  expect((await ask(new Browser())).error).toBe("token_limit");
});

test("a conversation belongs to the visitor who started it, and survives a reload", async () => {
  await site();
  w.say = list;
  const b = new Browser();
  const { id, text } = await ask(b);
  const saved = await b.json("/api/chat");
  expect(saved).toMatchObject({ id, messages: [{ role: "visitor", content: "What do they know?" }, { role: "assistant", content: text, facts: [{ object: "Go" }] }] });
  w.say = (_, m) => `${m.length} messages`;
  expect((await ask(b, "And?", id)).text).toBe("4 messages");
  expect((await ask(new Browser(), "Mine now", id)).status).toBe(404);
  expect(await new Browser().json("/api/chat")).toBeNull();
  await b.post("/api/visitor/leave");
  expect(await b.json("/api/chat")).toBeNull();
});

test("chat is closed until the owner opens it", async () => {
  const owner = await site();
  await owner.put("/api/settings/sharing", { chat: false, mcp: false, contact: "", contactVisibility: "hidden" });
  expect((await ask(new Browser())).status).toBe(404);
  expect((await new Browser().json("/api/status")).visitor.chat).toBe(false);
});

test("the suggested rules fit what the server accepts, in every language", () => {
  const lines = (s: string) => s.split("\n");
  for (const m of Object.values(messages)) {
    const rules = { allowedTopics: lines(m["rules.suggest.allowed"]), blockedTopics: lines(m["rules.suggest.blocked"]), instructions: m["rules.suggest.instructions"] };
    expect(Rules.safeParse(rules).error).toBeUndefined();
    expect(rules.blockedTopics).toHaveLength(18);
  }
  expect(["TR33 0006 1005 1978 6457 8413 26", "DE89370400440532013000", "+90 532 000 00 00", "2017 - 2020", "ISO 27001 and TLS 1.3"].map(isPrivate)).toEqual([true, true, true, false, false]);
});

test("the owner's rules reach the model", async () => {
  const owner = await site();
  await owner.put("/api/settings/rules", { allowedTopics: ["work"], blockedTopics: ["salary"], instructions: "Mention the blog." });
  let system = "";
  w.say = (_, m) => { system = m[0]!.text; return "ok"; };
  await ask(new Browser());
  for (const part of ["work", "salary", "Mention the blog."]) expect(system).toContain(part);
});

test("citations survive being cut into pieces", () => {
  const c = new Citations();
  c.offer([{ id: "f1" } as Statement, { id: "f12" } as Statement]);
  const pieces = ["A ", "[", "f1", "2]", " b [f1, f7", "] c [f", "9] d [link](x) [f"];
  const out = [...pieces.flatMap((p) => [...c.write(p)]), ...c.flush()].map((e) => (e as any).text).join("");
  expect(out).toBe("A [f12] b [f1] c d [link](x) [f");
  expect(c.used().map((f) => f.id)).toEqual(["f12", "f1"]);
});

test("an answer that breaks off still counts against the daily tokens", async () => {
  await site();
  const used = async () => Number((await w.db.query("SELECT tokens FROM token_usage"))[0]?.tokens ?? 0);
  const before = await used();
  w.say = () => { throw new Error("cut off"); };
  await ask(new Browser(), "A question that is long enough to be counted");
  expect(await used()).toBeGreaterThan(before);
});

test("words said before a search are taken back, and leave no notes behind", async () => {
  await site();
  w.say = (_, m) => last(m).type === "tool" ? `They know Go [${JSON.parse(last(m).text).skills[0].id}].`
    : new AIMessage({ content: "Let me look that up.", tool_calls: [{ name: "get_profile", args: {}, id: "c1" }] });
  const b = new Browser();
  const { events, facts, id } = await ask(b);
  const redo = events.findIndex((e) => e.type === "redo");
  expect(redo).toBeGreaterThan(0);
  expect(events.filter((e) => e.type === "redo")).toHaveLength(1);
  expect(events.filter((e) => e.type === "looking")).toHaveLength(1);
  const after = events.slice(redo).flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  expect(after).toBe(`They know Go [${facts[0]!.id}].`);
  expect((await b.json("/api/chat"))).toMatchObject({ id, messages: [{}, { content: after }] });
});

test("the owner can ask everybody to sign in first", async () => {
  const owner = await site();
  w.say = list;
  const early = new Browser();
  await ask(early);
  await owner.put("/api/settings/sharing", { chat: true, mcp: false, chatFor: "known", contact: "", contactVisibility: "hidden" });
  expect(await ask(new Browser())).toMatchObject({ status: 401, error: "visitor_sign_in" });
  // Also for somebody who talked to it before the change.
  expect(await ask(early)).toMatchObject({ status: 401 });
  expect(await early.json("/api/chat")).toBeNull();
  expect((await early.json("/api/status")).visitor).toMatchObject({ chat: true, signIn: "required" });

  w.gh.user = { id: 55, login: "grace" };
  await early.login("github", true);
  expect((await early.json("/api/status")).visitor).toMatchObject({ access: "known", signIn: "none" });
  expect((await ask(early)).status).toBe(200);
  // Signing in to ask never opens the dashboard.
  for (const path of ["/api/knowledge", "/api/conversations", "/api/settings/sharing"]) expect((await early.go(path)).status, path).toBe(401);
  const { url } = await (await owner.post("/api/invites", { label: "Acme", days: 1 })).json() as any;
  const guest = new Browser();
  await guest.post("/api/invites/redeem", { token: url.split("=")[1] });
  expect((await ask(guest)).status).toBe(200);
});

test("signing in is offered only when it would show more, without saying what", async () => {
  const owner = await site();
  let prompt = "";
  w.say = (_, m) => { prompt = m[0]!.text; return "Hello."; };
  expect((await new Browser().json("/api/status")).visitor.signIn).toBe("more");
  await ask(new Browser());
  expect(prompt).toContain("sign in from the menu");
  expect(prompt).not.toContain("Rust");

  const k = await owner.json("/api/knowledge");
  await owner.post("/api/knowledge/review", { decision: "approve", visibility: "hidden", ids: k.facts.filter((f: any) => f.object === "Rust").map((f: any) => f.id) });
  expect((await new Browser().json("/api/status")).visitor.signIn).toBe("none");
  await ask(new Browser());
  expect(prompt).not.toContain("sign in from the menu");
});

test("requirements of a job are looked up in one call, within what this visitor may see", async () => {
  await site();
  let seen: any;
  w.say = research("match_requirements", { requirements: [{ name: "Go", words: ["Go", "golang"] }, { name: "Rust", words: ["Rust"] }] }, (r) => { seen = r; return `Go is there [${r[0].found[0].id}].`; });
  const a = await ask(new Browser(), `How does this role fit?\n${"We need Go and Rust. ".repeat(300)}`);
  expect(a.text).toMatch(/^Go is there/);
  expect(seen.map((x: any) => [x.requirement, x.found.map((f: Statement) => f.object)])).toEqual([["Go", ["Go"]], ["Rust", []]]);
  expect(a.facts[0]).toMatchObject({ object: "Go", subjectType: "person", objectType: "programming_language" });
});

test("the exact thing a job asks for is found next to longer texts that mention more", async () => {
  const b = await site();
  const lines = ["Skill Keycloak", ...Array.from({ length: 9 }, (_, i) => `Project P${i} is an identity provider for access management with SSO and algorithms`)];
  w.answer = () => [{ subject: "OWNER", relation: "knows", object: "Keycloak", object_type: "technology", confidence: 1, quote: lines[0] },
    ...lines.slice(1).map((l, i) => ({ subject: `P${i}`, subject_type: "project", relation: "description", value: l, confidence: 1, quote: l }))];
  await w.api.knowledge.addDocument("more", lines.join("\n"), "ada"); await w.api.knowledge.idle();
  await b.post("/api/knowledge/review", { decision: "approve", visibility: "public", ids: (await b.json("/api/knowledge")).facts.filter((f: any) => f.status === "proposed").map((f: any) => f.id) });
  const reader = new Reader(w.api.store, 1);
  const found = await reader.searchEach(["IdP", "Keycloak", "identity provider", "access management", "SSO"], 6);
  expect(found.map((f) => f.object)).toContain("Keycloak");
  expect((await reader.search("go", 20)).map((f) => f.object)).toEqual(["Go"]);
});
