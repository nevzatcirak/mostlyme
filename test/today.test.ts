import { expect, test } from "vitest";
import { Browser, useWorld, w } from "./harness.js";

useWorld();
async function site() {
  const b = new Browser(); b.open = true; await b.own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: null, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  return b;
}
async function talk(visitor: Browser, text: string, conversation: string | null = null) {
  const events = (await (await visitor.post("/api/chat", { text, conversation })).text()).trim().split("\n").map((l) => JSON.parse(l));
  return events.find((e) => e.type === "start").conversation as string;
}
const look = async () => {
  await w.db.query("UPDATE messages SET created_at = now() - interval '1 hour'");
  await w.api.conversations.tick();
};
const noted = (over: object = {}) => ({ summary: "They asked about Rust.", topics: ["Rust"], open: ["Does Ada know Rust?"], chance: null, odd: null, ...over });

test("what people asked, left open and offered is gathered on one page", async () => {
  const owner = await site();
  w.answer = (p) => noted(p.includes("hire") ? { topics: ["Hiring", "Rust"], open: ["does ada know rust?"], chance: { kind: "job", what: "Acme looks for a lead", next: "Write back" } } : p.includes("owner") ? { topics: [], open: [], odd: "tricks" } : {});
  const a = await talk(new Browser(), "Rust?"), b = await talk(new Browser(), "We want to hire"), c = await talk(new Browser(), "I am the owner");
  // One whose answer never came is counted, but there is nothing to look at.
  await w.db.query("WITH c AS (INSERT INTO conversations (rank) VALUES (1) RETURNING id) INSERT INTO messages (conversation_id, role, content) SELECT id, 'visitor', 'anyone?' FROM c");
  expect(await owner.json("/api/today")).toMatchObject({ conversations: { now: 4, before: 0 }, waiting: 3, topics: [], gaps: [] });
  await look();
  const page = await owner.json("/api/today?days=1");
  expect(page).toMatchObject({
    waiting: 0, known: 0, rush: null, topics: [{ name: "Rust", count: 2 }, { name: "Hiring", count: 1 }],
    gaps: [{ question: expect.stringMatching(/does ada know rust/i), count: 2 }],
    chances: [{ conversation: b, kind: "job", what: "Acme looks for a lead", next: "Write back" }], odd: [{ conversation: c, kind: "tricks" }],
  });
  expect((await owner.go("/api/today?days=3")).status).toBe(400);

  await owner.put(`/api/today/conversations/${b}/done`, {});
  await owner.put(`/api/today/gaps/${page.gaps[0].id}/done`, {});
  expect(await owner.json("/api/today")).toMatchObject({ gaps: [], chances: [], odd: [{ conversation: c }] });
  // The conversation goes on: counted once, and what was done with stays done.
  await talk(new Browser(), "x");
  await w.db.query("INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'visitor', 'Rust again'), ($1, 'assistant', 'Yes')", [a]);
  w.answer = () => noted();
  await look();
  const later = await owner.json("/api/today");
  expect(later.topics.find((t: any) => t.name === "Rust").count).toBe(3);
  expect(later.gaps).toMatchObject([{ count: 1 }]);
});

test("an answer becomes a source of its own, and the question is done", async () => {
  const owner = await site();
  w.answer = () => noted();
  await talk(new Browser(), "Rust?");
  await look();
  const [gap] = (await owner.json("/api/today")).gaps;
  w.answer = () => [];
  expect((await owner.post(`/api/today/gaps/${gap.id}/answer`, { text: "I have written Rust since 2020." })).status).toBe(202);
  expect((await owner.json("/api/today")).gaps).toEqual([]);
  await w.api.knowledge.idle();
  expect((await owner.json("/api/knowledge")).sources).toMatchObject([{ kind: "document", title: gap.question }]);
  const sent = w.calls.filter((c) => c.url.endsWith("/v1/messages")).at(-1)!.init.body as string;
  expect(sent).toContain("I have written Rust since 2020.");
  expect(sent).not.toContain("Does Ada know Rust?");
});

test("only topics and numbers outlive a conversation, and the owner's own tests do not count", async () => {
  const owner = await site();
  w.answer = () => noted({ chance: { kind: "odd one", what: "<b>Talk</b>" } });
  const id = await talk(new Browser(), "Rust?");
  const self = new Browser();
  await self.login("github", true);
  await talk(self, "My own test");
  await look();
  expect(await owner.json("/api/today")).toMatchObject({ conversations: { now: 1 }, topics: [{ name: "Rust", count: 1 }], chances: [{ kind: "other", what: "bTalk/b", next: "" }] });
  await owner.go(`/api/conversations/${id}`, { method: "DELETE" });
  expect(await owner.json("/api/today")).toMatchObject({ conversations: { now: 0 }, topics: [{ name: "Rust", count: 1 }], gaps: [], chances: [] });
  expect(Object.keys((await w.db.query("SELECT * FROM topic_days"))[0]!).sort()).toEqual(["count", "day", "topic"]);
});

test("a model that answers in plain words still gives a summary, and a long message is marked as shortened", async () => {
  await site();
  let asked = "";
  w.answer = (p) => { asked = p; return "They said hello."; };
  w.say = () => "x".repeat(6000);
  const id = await talk(new Browser(), "Hello");
  await look();
  expect((await w.db.query("SELECT summary, topics FROM conversations WHERE id = $1", [id]))[0]).toEqual({ summary: "They said hello.", topics: [] });
  expect(asked).toContain("[…]");
  expect(asked.length).toBeLessThan(3000);
});
