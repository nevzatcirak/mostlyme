import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, test } from "vitest";
import { Citations } from "../src/server/agent.js";
import { readable, splitAnswer } from "../src/shared/answer.js";
import type { ChatMessage, Statement } from "../src/shared/schema.js";
import { Answer } from "../src/web/answer.js";
import Blocks from "../src/web/components.js";
import { period } from "../src/web/dates.js";
import { NotesContext } from "../src/web/notes.js";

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

/** The component code is fetched on first use, as in the browser; a first draw starts that. */
beforeAll(async () => { renderToStaticMarkup(createElement(Answer, { message: { role: "assistant", content: "```openui-lang\nroot = Answer([])\n```\n", facts: [] } })); await new Promise((r) => setTimeout(r, 1500)); });

const message = (content: string, facts: Statement[] = []): ChatMessage => ({ role: "assistant", content, facts });
const draw = (m: ChatMessage) => renderToStaticMarkup(createElement(Answer, { message: m, proof: true }));
/** As the owner sees it, with what each claim rests on. */
const drawBlocks = (code: string, facts: Statement[] = [], send?: () => void) => show(code, facts, { send, proof: true });
const show = (code: string, facts: Statement[], props: { send?: () => void; proof?: boolean } = {}) => renderToStaticMarkup(createElement(Answer, { ...props, message: message("```openui-lang\n" + code + "\n```\n", facts) }));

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
  const html = drawBlocks(code, facts, () => {});
  // Where nobody can ask, there is nothing to press.
  expect(drawBlocks(code, facts)).not.toContain("<button");
  for (const part of ["<h3>Work</h3>", '<ol class="timeline">', "<table", 'scope="col"', 'scope="row"', "<h3>Skills</h3>", "<button", "What next?"]) expect(html).toContain(part);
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
  // Whatever the model wrote stays inside the text; the only style attribute is the runtime's own wrapper.
  expect(html).not.toMatch(/<[^>]*\sstyle=.x/);
});

test("broken, cut-off or unknown code never blanks the answer", () => {
  const unknown = drawBlocks('root = Answer([a, b])\na = Hologram("x")\nb = FollowUps(["Still here?"])');
  expect(unknown).toContain("Still here?");
  const noRoot = draw(message("Intro.\n\n```openui-lang\nTimelineItem(\"Lost words here\"\n```\n"));
  expect(noRoot).toContain("Intro.");
  expect(noRoot).toContain("Lost words here");
  const cut = draw(message("Hi.\n\n```openui-lang\nroot = Answer([t])\nt = Timeline(\"Cut off ti"));
  expect(cut).toContain("Hi.");
  expect(cut).toContain("Cut off ti");
  for (const garbage of ["", "(((", "root = ", "root = Answer(7)", "root = Answer([1, null, {}])", '"unterminated']) expect(() => drawBlocks(garbage)).not.toThrow();
  expect(() => renderToStaticMarkup(createElement(Blocks, { code: "root = Answer(" }))).not.toThrow();
});

test("an entry without any real evidence says so", () => {
  const html = drawBlocks(`root = Answer([t])
t = Timeline("Work", [a, b])
a = TimelineItem("Real", ["f1"])
b = TimelineItem("Made up", [""])`, [fact("f1")]);
  expect(html.match(/No evidence/g)).toHaveLength(1);
  expect(html.indexOf("Made up")).toBeLessThan(html.indexOf("No evidence"));
});

test("fences: four backticks close a block, code of another kind stays code, and short words survive", () => {
  expect(splitAnswer("Hi\n```openui-lang\nroot = Answer([])\n````\nBye")).toEqual([
    { kind: "text", text: "Hi" }, { kind: "ui", code: "root = Answer([])", closed: true }, { kind: "text", text: "Bye" }]);
  expect(splitAnswer("```text\n```openui-lang\nroot = Answer([])\n```\nBye").map((p) => p.kind)).toEqual(["text"]);
  expect(readable('x = Group("Go", ["C", "AI"], ["f1"])')).toEqual(["Go", "C", "AI"]);
});

test("a fence in the middle of a line is never a block, however the text is cut", () => {
  const whole = 'Inline ```openui-lang\nx = "f99"\n```\n';
  for (let i = 1; i < whole.length; i++) {
    const c = new Citations();
    const out = [...c.write(whole.slice(0, i)), ...c.write(whole.slice(i)), ...c.flush()].map((e) => (e as any).text).join("");
    expect(out, `cut at ${i}`).toContain('"f99"');
  }
});

test("a table whose label column also has a name keeps every heading over its own cells", () => {
  const html = drawBlocks('root = Answer([c])\nc = CompareTable("Projects", ["Project", "What it does", "Area"], [r])\nr = Row("loom", ["Weaves", "Textiles"], ["f1"])', [fact("f1")]);
  expect(html).toMatch(/<thead><tr><th scope="col">Project<\/th><th scope="col">What it does<\/th><th scope="col">Area<\/th><\/tr><\/thead>/);
  expect(html).toContain('<td data-label="What it does">Weaves</td>');
  expect(html).toContain('<td data-label="Area">Textiles</td>');
  // One short row among full ones keeps its place.
  const short = drawBlocks('root = Answer([c])\nc = CompareTable("P", ["Speed", "Memory"], [r, s])\nr = Row("a", ["fast", "small"], ["f1"])\ns = Row("b", ["slow"], ["f1"])', [fact("f1")]);
  expect(short).toContain('<td data-label="Speed">slow</td>');
});

test("months are written for people, and an open end stays open", () => {
  expect(period("2024-10", null, "en")).toBe("Oct 2024 –");
  expect(period("2017-10", "2020-09", "tr")).toBe("Eki 2017 – Eyl 2020");
  expect(period(null, "2017-06", "en")).toBe("Jun 2017");
  expect(period("2020", "2023", "en")).toBe("2020 – 2023");
  expect(period("2024-13", null, "en")).toBe("2024-13 –");
  expect(period(null, "0050-03", "en")).toBe("Mar 50");
});

test("only an address the owner gave can be opened, and it leads exactly there", () => {
  const links = [{ site: "Medium", url: "https://medium.com/@ada" }, { site: "Wiki", url: "https://wiki.example/Ada_(1815)" }];
  const hrefs = (content: string, facts: Statement[] = []) => [...renderToStaticMarkup(createElement(Answer, { message: { role: "assistant", content, facts }, links })).matchAll(/<a href="(http[^"]*)"/g)].map((m) => m[1]);
  expect(hrefs("Read https://medium.com/@ada/. Or [Medium](https://medium.com/@ada?utm_source=x), or (https://wiki.example/Ada_(1815)), [wiki](https://wiki.example/Ada_(1815)).")).toEqual([links[0]!.url, links[0]!.url, links[1]!.url, links[1]!.url]);
  expect(hrefs("Go to https://evil.example or [Medium](https://evil.example/@ada) or [x](javascript:alert(1)) or https://medium.com/@ada?next=evil")).toEqual([]);
  expect(hrefs("See https://a.example/post", [fact("f1", { relation: "link", object: undefined, detail: "https://a.example/post" })])).toEqual(["https://a.example/post"]);
});

test("a card with many facts and a long address stays readable", () => {
  const url = "https://medium.com/@ada/a-very-long-title-that-says-everything-again-26edb53df78c";
  const facts = [...Array(8)].map((_, i) => fact(`f${i + 1}`, i ? {} : { relation: "link", object: undefined, detail: url }));
  const card = (n: number) => renderToStaticMarkup(createElement(NotesContext.Provider, { value: { proof: true, facts, base: "n" } }, createElement(Blocks, { code: `root = Answer([p])\np = Projects("Articles", [a])\na = Project("One", "About it", [${facts.slice(0, n).map((f) => `"${f.id}"`).join(", ")}], ["Go"], "f1")` })));
  const numbers = (html: string) => [...html.matchAll(/<sup><a href="#n(\d+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);
  expect(numbers(card(8))).toEqual([["1", "1"], ["2", "2"]]);
  expect(card(8)).toMatch(/<button[^>]*aria-label="6 more notes"[^>]*>\+/);
  expect(card(3)).not.toContain("more notes");
  expect(numbers(card(3)).map((m) => m[1])).toEqual(["1", "2", "3"]);
  expect(card(8)).toMatch(new RegExp(`<a href="${url}"[^>]*>medium.com</a>`));
});

test("a requirement is met only when a fact backs it, whatever the model says", () => {
  const code = `root = Answer([m])
m = Match("The role", [a, b, c, d])
a = Requirement("Go", "yes", "Built services in it.", ["f1"])
b = Requirement("Rust", "yes", "Wrote a kernel in it.", ["f99"])
c = Requirement("SQL", "partly", "Something close.", ["f2"])
d = Requirement("AWS", "expert", "x", ["f2"])`;
  const html = show(code, [fact("f1"), fact("f2")], { send: () => {} });
  // A level that does not exist is dropped by the parser.
  expect([...html.matchAll(/<li class="(\w+)"/g)].map((m) => m[1])).toEqual(["yes", "unknown", "partly"]);
  expect(html).toContain("Built services in it.");
  expect(html).not.toContain("kernel");
  expect(html).toContain("Ask about the open points");
});

test("a visitor gets the answer and its addresses, never what it rests on", () => {
  const facts = [
    fact("f1", { evidence: { basis: "linked", sources: [{ title: "Stop Polling", url: "https://medium.com/@ada/stop-1", quote: "q" }] } }),
    fact("f2", { subject: "Loom", relation: "link", object: undefined, detail: "https://github.com/ada/loom" }),
    fact("f3", { evidence: { basis: "private_source" } }),
  ];
  const plain = renderToStaticMarkup(createElement(Answer, { message: message("She wrote it [f1] and built Loom [f2][f3].", facts) }));
  expect(plain).toContain("<p>She wrote it and built Loom.</p>");
  expect([...plain.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual([["https://medium.com/@ada/stop-1", "Stop Polling"], ["https://github.com/ada/loom", "Loom"]]);
  expect(plain).not.toMatch(/<sup|<details|rests/);
  // An address the answer gives itself is not repeated.
  expect(renderToStaticMarkup(createElement(Answer, { message: message("Read https://medium.com/@ada/stop-1 [f1].", facts.slice(0, 1)) })).match(/<a /g)).toHaveLength(1);
  // An entry nothing backs is marked for the owner and left out for a visitor.
  const block = `root = Answer([t])\nt = Timeline("Work", [a, b])\na = TimelineItem("Engineer", ["f1"], "Acme")\nb = TimelineItem("Astronaut", ["f99"], "Nasa")`;
  expect(show(block, facts)).not.toContain("Astronaut");
  expect(show(block, facts)).toContain("Engineer");
  expect(drawBlocks(block, facts)).toContain("Astronaut");
});

test("an address said without https opens when it is the owner's, and no other does", () => {
  const show = (content: string) => renderToStaticMarkup(createElement(Answer, { message: { role: "assistant", content, facts: [fact("f1", { relation: "link", object: undefined, detail: "ada.example" })] } }));
  expect(show("Find her at ada.example. Or ask me.")).toContain('at <a href="https://ada.example" target="_blank" rel="noreferrer">ada.example</a>. Or');
  for (const text of ["me@ada.example", "evil.com", "ada.example.evil.com", "ada.example/login", "notada.example"]) expect(show(text), text).not.toMatch(/<p>[^]*<a /);
});
