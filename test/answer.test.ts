import { AIMessage } from "@langchain/core/messages";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Citations } from "../src/server/agent.js";
import { readable, splitAnswer } from "../src/shared/answer.js";
import type { ChatEvent, ChatMessage, Statement } from "../src/shared/schema.js";
import { Answer } from "../src/web/answer.js";
import Blocks from "../src/web/components.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

const fact = (id: string, extra: Partial<Statement> = {}): Statement => ({ id, subject: "Ada", relation: "works_at", object: "Acme", evidence: { basis: "self_declared" }, ...extra });
const run = (c: Citations, pieces: string[]) => [...pieces.flatMap((p) => [...c.write(p)]), ...c.flush()].map((e) => (e as any).text).join("");
const block = (inner: string) => "Here it is.\n\n```openui-lang\n" + inner + "\n```\nDone.";
const timeline = (ids: string) => `root = Answer([t])\nt = Timeline("Work", [i])\ni = TimelineItem("Engineer", ${ids}, "Acme", "2020")`;

test("an id inside a component is checked, however the block is cut into pieces", () => {
  const text = block(timeline('["f1", "f99", "f12"]'));
  for (const size of [1, 2, 3, 7, 1000]) {
    const c = new Citations();
    c.offer([fact("f1"), fact("f12")]);
    const out = run(c, text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!);
    expect(out, `pieces of ${size}`).toBe(block(timeline('["f1", "", "f12"]')));
    expect(c.used().map((f) => f.id)).toEqual(["f1", "f12"]);
  }
});

test("ids written another way are not a way around the check", () => {
  const c = new Citations();
  c.offer([fact("f1")]);
  const out = run(c, [block(timeline("['\\u0066\\u0039\\u0039', 'f1', \"see [f98] and [f1]\"]"))]);
  expect(out).not.toMatch(/f99|f98/);
  expect(out).toContain("f1");
  expect(c.used().map((f) => f.id)).toEqual(["f1"]);
});

test("text around a block still has its citations checked, and a cut-off block is kept as far as it goes", () => {
  const c = new Citations();
  c.offer([fact("f1")]);
  const out = run(c, ["A [f1] and [f7].\n\n``", "`openui-lang\nroot = Answer([a])\na = FollowUps([\"Why? [f7]", ]);
  expect(out.startsWith("A [f1] and.\n\n```openui-lang\nroot")).toBe(true);
  expect(out).not.toContain("f7");
  // Other fences are ordinary text.
  const d = new Citations();
  expect(run(d, ["```js\nlet a = 1;\n```\nok"])).toBe("```js\nlet a = 1;\n```\nok");
});

test("an answer with a component is streamed, saved and carries only real citations", async () => {
  const b = new Browser();
  b.open = true;
  await b.own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: { provider: "anthropic", model: "fast" }, fallback: { provider: "anthropic", model: "backup" } });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  w.answer = () => [{ subject: "OWNER", relation: "knows", object: "Go", object_type: "skill", confidence: 1, quote: "Skill Go" }];
  await w.api.knowledge.addDocument("cv", "Skill Go", "ada");
  await w.api.knowledge.idle();
  const k = await b.json("/api/knowledge");
  await b.post("/api/knowledge/review", { decision: "approve", visibility: "public", ids: k.facts.map((f: any) => f.id) });
  await b.put(`/api/knowledge/entities/${k.entities.find((e: any) => e.owner).id}`, { visibility: "public" });
  const asked: string[] = [];
  const ask = async () => {
    const res = await new Browser().post("/api/chat", { text: "Skills?", conversation: null });
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent);
    return { events, text: events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join(""), facts: events.flatMap((e) => (e.type === "facts" ? e.facts : [])), error: events.find((e) => e.type === "error")?.error };
  };
  const skills = (ids: string) => (model: string, m: any[]) => {
    asked.push(model);
    if (model === "fast") return "HANDOVER";
    if (m.at(-1)!.type !== "tool") return new AIMessage({ content: "", tool_calls: [{ name: "get_profile", args: {}, id: "c1" }] });
    const id = JSON.parse(m.at(-1)!.text).skills[0].id;
    return `Skills below.\n\n\`\`\`openui-lang\nroot = Answer([s])\ns = Skills("Skills", [g])\ng = Group("Languages", ["Go"], ${ids.replaceAll("REAL", id)})\n\`\`\``;
  };
  w.say = skills('["REAL", "f424242"]');
  const answer = await ask();
  expect(answer.error).toBeUndefined();
  expect(answer.facts.map((f) => f.object)).toEqual(["Go"]);
  expect(answer.text).not.toContain("f424242");
  expect(answer.text).toContain(`["${answer.facts[0]!.id}", ""]`);
  expect(asked).toEqual(["fast", "main", "main"]);
  // The small model cannot draw components: it hands over, and a failing main model still lets the backup answer before any words.
  w.say = (model) => { if (model === "fast") return "HANDOVER"; if (model === "main") throw new Error("down"); return "From the backup."; };
  expect((await ask()).text).toBe("From the backup.");
  // A reload gives the same thing back.
  const bb = new Browser();
  w.say = skills('["REAL"]');
  const res = await bb.post("/api/chat", { text: "Skills?", conversation: null });
  const live = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent).flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  expect((await bb.json("/api/chat")).messages[1].content).toBe(live);
});

const message = (content: string, facts: Statement[] = []): ChatMessage => ({ role: "assistant", content, facts });
const draw = (m: ChatMessage) => renderToStaticMarkup(createElement(Answer, { message: m }));
const drawBlocks = (code: string, facts: Statement[] = []) => renderToStaticMarkup(createElement(Answer, { message: message("```openui-lang\n" + code + "\n```\n", facts) }));

test("the split between text and blocks, and the words of a broken block", () => {
  expect(splitAnswer("a\n```openui-lang\nroot = X()\n```\nb").map((p) => p.kind)).toEqual(["text", "ui", "text"]);
  expect(splitAnswer("a\n```openui-lang\nroot = X(").map((p) => p.kind === "ui" && p.closed)).toEqual([false, false]);
  expect(readable('x = Foo("Hello there", "f1", "https://a.b/c", \'Single one\') // "ignored"')).toEqual(["Hello there", "Single one"]);
});

test("components are drawn as real headings, lists and tables, with numbered notes", async () => {
  const facts = [fact("f1", { relation: "link", object: "https://example.com/p", evidence: { basis: "self_declared" } }), fact("f2")];
  const code = `root = Answer([t, p, c, s, u])
t = Timeline("Work", [i])
i = TimelineItem("Engineer", ["f2"], "Acme", "2020", "2023")
p = Projects("Projects", [pr, bad])
pr = Project("Site", "A site", ["f1"], ["Go", "SQL"], "f1")
bad = Project("Evil", "x", ["f2"], [], "f9")
c = CompareTable("Compare", ["A", "B"], [r])
r = Row("Speed", ["fast", "slow"], ["f2"])
s = Skills("Skills", [g])
g = Group("Code", ["Go"], ["f1"])
u = FollowUps(["What next?"])`;
  const html = drawBlocks(code, facts);
  for (const part of ["<h3>Work</h3>", '<ol class="list">', "<table", 'scope="col"', 'scope="row"', "<h3>Skills</h3>", "<button", "What next?"]) expect(html).toContain(part);
  expect(html).toContain('<a href="https://example.com/p" target="_blank" rel="noreferrer noopener">example.com/p</a>');
  expect(html).toMatch(/<sup><a href="#[^"]+2"[^>]*>2<\/a><\/sup>/);
  // A link id that was never delivered shows nothing.
  expect(html).not.toContain("f9");
});

test("addresses are links only when they are http or https", () => {
  const evil = [fact("f1", { relation: "link", object: "javascript:alert(1)" }), fact("f2", { relation: "link", object: "data:text/html,x" })];
  const html = drawBlocks('root = Answer([p])\np = Projects("P", [a, b])\na = Project("A", "d", ["f1"], [], "f1")\nb = Project("B", "d", ["f2"], [], "https://evil.example/x")', evil);
  expect(html).not.toMatch(/href="(javascript|data|https:\/\/evil)/);
  expect(html).toContain("javascript:alert(1)");
  expect(html).toContain("https://evil.example/x");
});

test("markup, styles and images from the model are text", () => {
  const html = drawBlocks('root = Answer([t])\nt = Timeline("<img src=https://x.example/a.png onerror=alert(1)>", [i])\ni = TimelineItem("<script>alert(1)</script>", [], "<b style=\'x\'>p</b>")');
  expect(html).not.toMatch(/<(img|script|b)[ >]/);
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain(" style=");
});

test("broken, cut-off or unknown code never blanks the answer", () => {
  const unknown = drawBlocks('root = Answer([a, b])\na = Hologram("x")\nb = FollowUps(["Still here?"])');
  expect(unknown).toContain("Still here?");
  const noRoot = draw(message("Intro.\n\n```openui-lang\nTimelineItem(\"Lost words here\"\n```\n"));
  expect(noRoot).toContain("Intro.");
  expect(noRoot).toContain("Lost words here");
  const cut = draw(message("Hi.\n\n```openui-lang\nroot = Answer([t])\nt = Timeline(\"Cut off ti"));
  expect(cut).toContain("Hi.");
  for (const garbage of ["", "(((", "root = ", "root = Answer(7)", "root = Answer([1, null, {}])", '"unterminated']) expect(() => drawBlocks(garbage)).not.toThrow();
  expect(() => renderToStaticMarkup(createElement(Blocks, { code: "root = Answer(" }))).not.toThrow();
});
