import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { toolsFor, type Place } from "../src/server/tools.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

const call = (name: string, args = {}) => new AIMessage({ content: "", tool_calls: [{ name, args, id: `c${Math.random()}` }] });
const ref = (model: string) => ({ provider: "anthropic", model });
const SECRET = "xyzzy-secret-search";

async function site(models: object = {}, limits = {}) {
  const b = await new Browser().own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: ref("main"), fast: null, fallback: null, ...models });
  await b.put("/api/settings/limits", { dailyTokens: 100_000, dailyMessagesPerVisitor: 30, modelCallsPerTurn: 6, ...limits });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  w.answer = () => [{ subject: "OWNER", relation: "knows", object: "Go", object_type: "skill", confidence: 1, quote: "Skill Go" }];
  await w.api.knowledge.addDocument("cv", "Skill Go", "ada");
  await w.api.knowledge.idle();
  const k = await b.json("/api/knowledge");
  await b.post("/api/knowledge/review", { decision: "approve", visibility: "public", ids: k.facts.map((f: any) => f.id) });
  await b.put(`/api/knowledge/entities/${k.entities.find((e: any) => e.owner).id}`, { visibility: "public" });
  return b;
}
const ask = async (text = "What do they know?") => { await (await new Browser().post("/api/chat", { text, conversation: null })).text(); };
const thread = async (b: Browser) => (await b.json(`/api/conversations/${(await b.json("/api/conversations")).items[0].id}`)).thread as any[];

test("the owner sees how an answer came about, and no words are kept with it", async () => {
  const b = await site({ fast: ref("small") });
  w.say = (model: string, m: BaseMessage[]) => model === "small" ? "HANDOVER" : m.at(-1)!.type === "tool" ? "They know Go." : call("search_facts", { query: `go ${SECRET}` });
  await ask();
  const [question, answer] = await thread(b);
  expect(question.how).toBeUndefined();
  expect(answer.how).toMatchObject({ outcome: "ok", version: JSON.parse(readFileSync("package.json", "utf8")).version });
  expect(answer.how.steps.map((s: any) => [s.kind, s.name, s.tokens, s.facts, s.error])).toEqual([
    ["small", "small", 100, 0, null], ["main", "main", 100, 0, null], ["tool", "search_facts", null, 1, null], ["main", "main", 100, 0, null]]);
  expect(answer.how.firstMs).toBeLessThanOrEqual(answer.how.ms);
  const kept = JSON.stringify([await w.db.query("SELECT * FROM traces"), await w.db.query("SELECT * FROM trace_steps")], (_, v) => (typeof v === "bigint" ? String(v) : v));
  expect(kept).not.toContain(SECRET);
  // Visitors get nothing of it.
  const visitor = new Browser();
  await (await visitor.post("/api/chat", { text: "And?", conversation: null })).text();
  expect(JSON.stringify(await visitor.json("/api/chat"))).not.toMatch(/"how"|"steps"/);
});

test("a question without an answer says why, without what the provider wrote", async () => {
  const b = await site();
  w.say = () => { throw new Error(`Bad request: ${SECRET}`); };
  await ask();
  const [question] = await thread(b);
  expect(question.how).toMatchObject({ outcome: "error", steps: [{ kind: "main", error: "failed" }] });
  expect(JSON.stringify(await w.db.query("SELECT error FROM trace_steps"))).not.toContain(SECRET);
  await b.put("/api/settings/limits", { dailyTokens: 1000, dailyMessagesPerVisitor: 30, modelCallsPerTurn: 6 });
  await w.db.query("UPDATE token_usage SET tokens = 5000");
  await ask();
  expect((await thread(b)).at(-1).how).toMatchObject({ outcome: "limit", steps: [] });
});

test("it goes with the conversation, and a failure to keep it costs no answer", async () => {
  const b = await site();
  await ask();
  const { items } = await b.json("/api/conversations");
  await b.del(`/api/conversations/${items[0].id}`);
  expect(await w.db.query("SELECT 1 FROM traces")).toEqual([]);
  await w.db.query("DROP TABLE trace_steps");
  await w.db.query("ALTER TABLE traces RENAME TO gone");
  const visitor = new Browser();
  const said = await (await visitor.post("/api/chat", { text: "Hi", conversation: null })).text();
  expect(said).toContain('"done"');
  expect((await visitor.json("/api/chat")).messages).toHaveLength(2);
});

test("every place offers a tool once, and what belongs to the owner only to them", () => {
  const names = (place: Place) => toolsFor(place).map((t) => t.name);
  for (const place of ["chat", "everyone", "owner"] as const) expect(new Set(names(place)).size).toBe(names(place).length);
  expect(names("everyone").sort()).toEqual(["get_experience", "get_profile", "get_project", "list_accounts", "list_posts", "list_projects", "list_publications", "search_facts"]);
  expect(names("chat").sort()).toEqual(["get_experience", "get_profile", "get_project", "list_posts", "list_projects", "list_publications", "match_requirements", "search_facts"]);
  expect(names("owner")).toEqual(expect.arrayContaining([...names("everyone"), "list_requests", "read_conversation"]));
  for (const t of [...toolsFor("chat"), ...toolsFor("everyone")]) expect(t.changes).toBeUndefined();
  const en = JSON.parse(readFileSync("src/web/locales/en.json", "utf8"));
  for (const name of [...names("chat"), "read_page", "offer_request"]) expect(en).toHaveProperty([`how.tool.${name}`]);
});
