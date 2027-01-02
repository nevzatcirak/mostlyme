import { AIMessage } from "@langchain/core/messages";
import { expect, test, vi } from "vitest";
import type { ChatEvent } from "../src/shared/schema.js";
import { createApp } from "../src/server/app.js";
import { PAGES_A_DAY } from "../src/server/chat.js";
import { allowed, isPublic, openPage, pageUrl, readable, readPage, type Fetched, type Get } from "../src/server/pages.js";
import { Browser, http, ScriptedModel, URL_, useWorld, w } from "./harness.js";

const html = (body: string, more: Partial<Fetched> = {}): Fetched => ({ status: 200, type: "text/html; charset=utf-8", body, ...more });
const AD = `Backend engineer. ${"You build services in Go and run them on Kubernetes. ".repeat(6)}`;
const site = (pages: Record<string, Fetched>) => vi.fn<Get>(async (url) => pages[url.href] ?? { status: 404, type: "text/html", body: "" });
const read = (url: string, get: Get) => readPage(pageUrl(url)!, get);

test("only ordinary public addresses can be opened", async () => {
  expect(pageUrl("http://jobs.example/a#b")?.href).toBe("https://jobs.example/a");
  for (const bad of ["https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://localhost/", "https://jobs.example:8443/", "https://a:b@jobs.example/", "ftp://jobs.example/", "file:///etc/passwd", "nothing"]) expect(pageUrl(bad), bad).toBeNull();
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.18.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "x"]) expect(isPublic(ip), ip).toBe(false);
  for (const ip of ["140.82.121.4", "2a01:4f8::1", "2606:4700::1111"]) expect(isPublic(ip), ip).toBe(true);
  await expect(openPage(new URL("https://localhost/"), AbortSignal.timeout(5000))).rejects.toThrow("not public");
});

test("a site's robots file decides", () => {
  const file = "User-agent: Googlebot\nUser-agent: bingbot\nAllow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/jobs\nDisallow: /*.pdf$\nDisallow: # nothing\n";
  for (const [path, may] of [["/", true], ["/private/x", false], ["/private/jobs/1", true], ["/a.pdf", false], ["/a.pdf?x", true]] as const) expect(allowed(file, path), path).toBe(may);
  expect(allowed("User-agent: *\nDisallow: /", "/jobs/1")).toBe(false);
  expect(allowed("User-agent: *\nAllow: /\n\nUser-agent: MostlyMe\nDisallow: /", "/jobs/1")).toBe(false);
  expect(allowed("", "/x")).toBe(true);
  expect(allowed("User-agent: *\nContent-Signal: search=yes, ai-input=no\nAllow: /x", "/jobs")).toBe(false);
  expect(allowed("User-agent: *\nContent-Signal: search=yes,ai-train=no\nAllow: /", "/jobs")).toBe(true);
  const start = Date.now();
  allowed(`User-agent: *\nDisallow: /${"*a".repeat(2000)}b$`, `/${"a".repeat(5000)}`);
  expect(Date.now() - start).toBeLessThan(500);
});

test("a page is read only where the site allows it, also after a redirect", async () => {
  expect(await read("https://jobs.example/1", site({ "https://jobs.example/1": html(`<title>A &amp; B</title><nav>Menu</nav><p>${AD}</p>`) }))).toMatchObject({ ok: true, title: "A & B", text: expect.not.stringContaining("Menu") });
  const closed = site({ "https://jobs.example/robots.txt": html("User-agent: *\nDisallow: /", { type: "text/plain" }), "https://jobs.example/1": html(AD) });
  expect(await read("https://jobs.example/1", closed)).toEqual({ ok: false, why: "closed" });
  expect(closed).toHaveBeenCalledTimes(1);
  // A short address that leads to a closed site stops there, and one that leads inside goes nowhere.
  const moved = (location: string) => site({ "https://s.example/1": html("", { status: 302, location }), "https://jobs.example/robots.txt": html("User-agent: *\nDisallow: /"), "https://jobs.example/1": html(AD) });
  expect(await read("https://s.example/1", moved("https://jobs.example/1"))).toEqual({ ok: false, why: "closed" });
  const inside = moved("http://169.254.169.254/latest");
  expect(await read("https://s.example/1", inside)).toEqual({ ok: false, why: "failed" });
  expect(inside.mock.calls.every(([u]) => u.hostname === "s.example")).toBe(true);
  for (const [res, why] of [[html(AD, { status: 999 }), "closed"], [html(AD, { type: "application/pdf" }), "failed"], [html("<p>Please turn on JavaScript</p>"), "failed"], [html("", { status: 302, location: "/1" }), "failed"]] as const) {
    expect(await read("https://jobs.example/1", site({ "https://jobs.example/1": res }))).toEqual({ ok: false, why });
  }
  expect(await read("https://jobs.example/1", site({ "https://jobs.example/robots.txt": html("", { status: 503 }), "https://jobs.example/1": html(AD) }))).toEqual({ ok: false, why: "closed" });
});

test("a post on X is read through the service for quoting it", async () => {
  const quote = "https://publish.x.com/oembed?url=https%3A%2F%2Fx.com%2Fada%2Fstatus%2F12&omit_script=true&dnt=true";
  const x = site({ [quote]: { status: 200, type: "application/json", body: JSON.stringify({ author_name: "Ada", html: "<blockquote><p>Agents need identity &amp; care</p>&mdash; Ada (@ada)</blockquote>" }) } });
  expect(await read("https://twitter.com/ada/status/12?s=08", x)).toMatchObject({ ok: true, title: "Post on X by Ada", text: expect.stringContaining("Agents need identity & care") });
  expect(x.mock.calls.map(([u]) => u.href)).toEqual([quote]);
  expect(await read("https://x.com/ada/status/13", x)).toEqual({ ok: false, why: "failed" });
  // Anything else there goes the usual way.
  await read("https://x.com/ada", x);
  expect(x.mock.calls.at(-1)![0].href).toBe("https://x.com/ada");
});

test("the description that a job page carries for search engines is preferred", () => {
  const job = { "@graph": [{ "@type": "JobPosting", title: "Backend engineer", hiringOrganization: { name: "Babbage" }, description: "&lt;p&gt;Go &amp;amp; Kubernetes&lt;/p&gt;" }] };
  expect(readable(`<title>Jobs</title><script type="application/ld+json">${JSON.stringify(job)}</script><p>Around it</p>`)).toEqual({ title: "Backend engineer", text: "Backend engineer\nBabbage\nGo & Kubernetes" });
  expect(readable('<script type="application/ld+json">{broken</script><style>p{}</style><p>One</p><p>Two').text).toBe("One\nTwo");
  expect(readable(`<TITLE>İş İlanı</TITLE><p>${"İ".repeat(50)}</p><NAV>Menü</NAV><p>Yazılım</p>`)).toEqual({ title: "İş İlanı", text: `${"İ".repeat(50)}\nYazılım` });
  const start = Date.now();
  readable("<script>".repeat(150_000)); readable("<a ".repeat(300_000)); readable("<nav>".repeat(200_000));
  expect(Date.now() - start).toBeLessThan(3000);
});

// ---- In the chat ----

useWorld();

async function open(pages: Record<string, Fetched>) {
  const get = site(pages);
  w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, http, undefined, async ({ model }) => new ScriptedModel(model), undefined, get);
  const b = new Browser();
  await b.own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: { provider: "anthropic", model: "fast" }, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  const visitor = new Browser();
  const ask = async (text: string) => (await (await visitor.post("/api/chat", { text, conversation: null })).text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent);
  return { b, get, ask };
}
const names = (options: any) => (options.tools ?? []).map((t: any) => t.name);
/** Asks for a page, then says what came back. */
const opens = (url: string, kind = "job_ad") => (_: string, m: any[]) => (m.at(-1).type === "tool" ? `Got: ${m.at(-1).text}` : new AIMessage({ content: "", tool_calls: [{ name: "read_page", args: { wants: "w", kind, url }, id: "p1" }] }));
const said = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");

test("the assistant reads a job ad from its address", async () => {
  const { get, ask } = await open({ "https://jobs.example/1": html(`<p>${AD}</p>`) });
  const models: string[] = [];
  w.say = (model, m) => { models.push(model); return opens("https://jobs.example/1")(model, m); };
  const events = await ask("Does this fit her? (https://jobs.example/1).");
  expect(said(events)).toContain("Kubernetes");
  expect(events.some((e) => e.type === "paste")).toBe(false);
  expect(new Set(models)).toEqual(new Set(["main"]));
  // Asked again soon, it is not fetched again.
  const before = get.mock.calls.length;
  await ask("And https://jobs.example/1 once more?");
  expect(get.mock.calls.length).toBe(before);
});

test("where a site keeps assistants out, the visitor gets a box for the text", async () => {
  const { get, ask } = await open({ "https://closed.example/robots.txt": html("User-agent: *\nDisallow: /"), "https://closed.example/1": html(AD) });
  w.say = opens("https://closed.example/1");
  const events = await ask("https://closed.example/1 fits?");
  expect(events.filter((e) => e.type === "paste")).toHaveLength(1);
  expect(said(events)).not.toContain("Go and run");
  expect(get.mock.calls.map(([u]) => u.pathname)).toEqual(["/robots.txt"]);
});

test("the box is for job ads, not for any page that stays closed", async () => {
  const { ask } = await open({ "https://closed.example/robots.txt": html("User-agent: *\nDisallow: /") });
  const told: string[] = [];
  w.say = (_m, m) => { if (m.at(-1)!.type === "tool") told.push(m.at(-1)!.text); return opens("https://closed.example/1", "post")("", m); };
  const events = await ask("Bu işe ne diyorsun? https://closed.example/1");
  expect(events.some((e) => e.type === "paste")).toBe(false);
  expect(told[0]).toContain("Do not call it a job ad");
});

test("only what the visitor wrote is opened, only as often as allowed, and the owner can turn it off", async () => {
  const { b, get, ask } = await open(Object.fromEntries(Array.from({ length: PAGES_A_DAY + 1 }, (_, i) => [`https://jobs.example/${i}`, html(AD)])));
  const offered: string[][] = [];
  const spy = (url: string) => (model: string, m: any[], options: any) => { offered.push(names(options)); return opens(url)(model, m); };
  w.say = spy("https://other.example/secret");
  expect(said(await ask("See https://jobs.example/0"))).toContain("Only an address that the visitor wrote");
  expect(get).not.toHaveBeenCalled();
  for (let i = 0; i <= PAGES_A_DAY; i++) {
    w.say = spy(`https://jobs.example/${i}`);
    expect((await ask(`https://jobs.example/${i}`)).some((e) => e.type === "paste"), String(i)).toBe(i === PAGES_A_DAY);
  }
  expect(offered.every((o) => !o.length || o.includes("read_page"))).toBe(true);
  offered.length = 0;
  await b.put("/api/settings/sharing", { ...(await b.json("/api/settings/sharing")), pages: false });
  w.say = (_m, _t, options) => { offered.push(names(options)); return "Hello."; };
  await ask("https://jobs.example/0");
  expect(offered.flat()).not.toContain("read_page");
});
