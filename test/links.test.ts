import { AIMessage } from "@langchain/core/messages";
import { expect, test } from "vitest";
import { linkNames, mediumAccount, readLink } from "../src/shared/links.js";
import type { Knowledge } from "../src/shared/schema.js";
import { parseFeed, toText } from "../src/server/articles.js";
import { Reader } from "../src/server/reader.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

const item = (title: string, link: string, html: string, date = "Mon, 08 Dec 2025 14:27:11 GMT") =>
  `<item><title><![CDATA[${title}]]></title><link>${link}?source=rss-1------2</link><guid isPermaLink="false">https://medium.com/p/1</guid><category><![CDATA[jwt]]></category><dc:creator><![CDATA[Ada]]></dc:creator><pubDate>${date}</pubDate><content:encoded><![CDATA[${html}]]></content:encoded></item>`;
const feed = (...items: string[]) => new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title><![CDATA[Stories by Ada on Medium]]></title><link>https://medium.com/@ada</link>${items.join("")}</channel></rss>`);
const URL1 = "https://medium.com/@ada/stop-polling-26ed";
const HTML = "<p>Shared Signals lets systems &amp; services push events.</p><p>I built the receiver at Babbage &#38; Co.</p><pre>&lt;item&gt;<br>mail me: ada@example.com</pre>";
const out = (over: object) => ({ subject: "ARTICLE", subject_type: null, relation: "covers", object: null, object_type: null, value: null, started: null, ended: null, confidence: 0.9, quote: "Shared Signals lets systems & services push events.", ...over });
const covers = (object: string) => out({ object, object_type: "skill" });

async function owner() {
  const b = await new Browser().own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "m1" }, fast: null, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: true, contact: "", contactVisibility: "hidden" });
  const see = () => b.json("/api/knowledge") as Promise<Knowledge>;
  const add = async (address: string, visibility = "public", articles = false) => { const r = await b.post("/api/knowledge/links", { address, visibility, articles }); await w.api.knowledge.idle(); return r; };
  const approve = async (visibility: string, pick: (f: Knowledge["facts"][number]) => boolean = () => true) => b.post("/api/knowledge/review", { decision: "approve", visibility, ids: (await see()).facts.filter(pick).map((f) => f.id) });
  return { b, see, add, approve };
}

test("an address is read as people type it, and only a safe one is taken", () => {
  expect(readLink("medium.com/@nevzatcirak")).toEqual({ url: "https://medium.com/@nevzatcirak", site: "Medium" });
  expect(readLink("http://www.LinkedIn.com/in/ada/?trk=x#a")).toEqual({ url: "https://www.linkedin.com/in/ada", site: "LinkedIn" });
  expect(readLink("ada.example/")).toEqual({ url: "https://ada.example", site: "ada.example" });
  expect(readLink("youtube.com/watch?v=abc&utm_source=x")!.url).toBe("https://youtube.com/watch?v=abc");
  expect(readLink("ada.example/a/?next=/b/")!.url).toBe("https://ada.example/a?next=/b/");
  for (const bad of ["", "ada", "github.com", "javascript:alert(1)", "data:text/html,x", "https://u:p@ada.example", "https://ada.example:8443", "http://127.0.0.1/x", "http://[::1]/", "localhost/x", "ada@example.com", "a b.com"]) expect(readLink(bad), bad).toBeNull();
  expect(readLink("notmedium.com/@ada")!.site).toBe("notmedium.com");
  expect([mediumAccount("https://medium.com/@Ada"), mediumAccount("ada.medium.com"), mediumAccount("medium.com/havelsan"), mediumAccount("ada.example/@ada")]).toEqual(["ada", "ada", null, null]);
});

test("each visitor gets only the links meant for them", async () => {
  const { b, see, add } = await owner();
  await add("medium.com/@ada"); await add("linkedin.com/in/ada", "known"); await add("ada.example", "hidden");
  expect((await see()).links.map((l) => [l.site, l.visibility])).toEqual([["Medium", "public"], ["LinkedIn", "known"], ["ada.example", "hidden"]]);
  expect((await new Browser().json("/api/status")).visitor.links).toEqual([{ site: "Medium", url: "https://medium.com/@ada" }]);
  const sites = async (rank: 1 | 2 | 3 | 9) => (await new Reader(w.api.store, rank).profile()).links.map((l) => l.site);
  expect([await sites(1), await sites(2), await sites(3), await sites(9)]).toEqual([["Medium"], ["Medium", "LinkedIn"], ["Medium", "LinkedIn"], ["Medium", "LinkedIn", "ada.example"]]);
  expect(await new Reader(w.api.store, 1).hasMore()).toBe(true);
  // The same address again changes who sees it, and nothing else.
  await add("https://medium.com/@ada/", "invited");
  const { links } = await see();
  expect(links).toHaveLength(3);
  expect(links[0]).toMatchObject({ visibility: "invited" });
  await b.put(`/api/knowledge/links/${links[1]!.id}`, { visibility: "public" });
  await b.go(`/api/knowledge/links/${links[0]!.id}`, { method: "DELETE" });
  expect((await new Browser().json("/api/status")).visitor.links.map((l: any) => l.site)).toEqual(["LinkedIn"]);
  await b.put("/api/settings/sharing", { chat: false, mcp: true, contact: "", contactVisibility: "hidden" });
  expect((await new Browser().json("/api/status")).visitor.links).toEqual([]);
  expect(await (await add("javascript:alert(1)")).json()).toEqual({ error: "link_invalid" });
  expect((await new Browser().post("/api/knowledge/links", { address: "a.example", visibility: "public" })).status).toBe(401);
});

test("a feed is taken apart without trusting what is inside its texts", () => {
  const [a, b] = parseFeed(`<rss><channel>${item("Tags </item><item> &amp; more", URL1, HTML)}${item("Second", "javascript:alert(1)", "x")}</channel></rss>`);
  expect(a).toMatchObject({ title: "Tags & more", url: URL1, published: "2025-12" });
  expect(a!.text).toBe("Shared Signals lets systems & services push events.\nI built the receiver at Babbage & Co.\n<item>\nmail me: ada@example.com");
  expect(b).toBeUndefined();
  expect(parseFeed("<rss><item><title><![CDATA[open")).toEqual([]);
  expect(toText("<style>a{}</style><b>x</b>&#0;&#x1F600;&unknown;")).toBe("x😀&unknown;");
});

test("articles wait for approval, then show what they prove and no more", async () => {
  const { b, see, add, approve } = await owner();
  w.feed = () => feed(item("Stop Polling", URL1, HTML));
  let prompt = "";
  w.answer = (p) => (prompt = p, [
    out({ relation: "description", value: "How systems push security events." }), out({ relation: "description", value: "A second one." }), covers("Shared Signals"),
    covers("Kafka"), // never mentioned
    out({ subject: "Shared Signals", subject_type: "skill", relation: "uses", object: "events", object_type: "skill" }), // not about the author
    out({ subject: "OWNER", relation: "works_at", object: "Babbage & Co", object_type: "organization", quote: "I built the receiver at Babbage & Co." }),
    out({ subject: "OWNER", relation: "link", value: "ada@example.com", quote: "mail me: ada@example.com" }),
  ]);
  expect(await (await add("medium.com/@ada", "public", true)).json()).toEqual({ reading: 1 });
  expect(prompt).toContain("an article that OWNER wrote");
  expect(w.calls.filter((c) => c.url.includes("medium.com")).map((c) => [c.url, c.init.redirect])).toEqual([["https://medium.com/feed/@ada", "manual"]]);
  const k = await see();
  expect(k.sources).toMatchObject([{ kind: "article", title: "Stop Polling", url: URL1, status: "ready", found: 5, dropped: 2 }]);
  expect(k.facts.every((f) => f.status === "proposed" && f.effective === "hidden")).toBe(true);
  expect(k.proposals).toEqual([]);
  expect(await new Reader(w.api.store, 1).publications()).toEqual([]);

  await approve("public");
  const reader = new Reader(w.api.store, 1);
  expect(await reader.publications()).toMatchObject([{ title: "Stop Polling", published: "2025-12", author: { basis: "linked" }, description: { text: "How systems push security events.", basis: "linked" }, link: { text: URL1 }, covers: [{ text: "Shared Signals" }] }]);
  // What she says about herself in it stays her own word, with the place where she said it.
  const [job] = await reader.search("babbage", 5);
  expect(job!.evidence).toEqual({ basis: "self_declared", sources: [{ title: "Stop Polling", url: URL1, quote: "I built the receiver at Babbage & Co." }] });

  // Who may not know about the article does not learn of it from another fact.
  await approve("invited", (f) => f.relation === "wrote");
  expect((await reader.search("babbage", 5))[0]!.evidence).toEqual({ basis: "self_declared" });

  // Nothing new: no model runs, and decisions stay.
  const link = (await see()).links[0]!;
  const again = async () => { const r = await (await b.post(`/api/knowledge/links/${link.id}/articles`)).json(); await w.api.knowledge.idle(); return r; };
  prompt = "";
  expect([await again(), prompt]).toEqual([{ reading: 0 }, ""]);
  w.feed = () => feed(item("Stop Polling", URL1, `${HTML}<p>Now longer.</p>`), item("Second", "https://medium.com/havelsan/second-1", "<p>Shared Signals again.</p>"));
  expect(await again()).toEqual({ reading: 2 });
  const after = await see();
  expect(after.sources).toHaveLength(2);
  expect(after.facts.find((f) => f.relation === "wrote" && f.object === "Stop Polling")).toMatchObject({ status: "approved", visibility: "invited" });
  // A new title is still the same article, and another one with an old title is not.
  expect(after.facts.find((f) => f.object === "Second")).toMatchObject({ status: "proposed" });
  w.feed = () => feed(item("Stop Polling, Again", URL1, HTML), item("Stop Polling", "https://medium.com/@ada/other-3", "<p>Shared Signals anew.</p>"));
  expect(await again()).toEqual({ reading: 2 });
  const last = await see();
  expect(last.entities.filter((e) => e.type === "publication").map((e) => [e.name, e.status])).toEqual([["Second", "proposed"], ["Stop Polling", "approved"], ["Stop Polling", "proposed"]]);
  expect(last.facts.filter((f) => f.relation === "wrote" && f.status === "approved")).toHaveLength(1);
});

test("a feed that cannot be read saves nothing and says why", async () => {
  const { see, add } = await owner();
  const error = async (address = "medium.com/@ada") => (await (await add(address, "public", true)).json()).error;
  expect(await error()).toBe("medium_not_found");
  w.feed = () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
  expect(await error()).toBe("medium_failed");
  w.feed = () => new Response("<html>sign in</html>");
  expect(await error()).toBe("medium_failed");
  w.feed = () => { throw new Error("offline"); };
  expect(await error()).toBe("medium_failed");
  w.feed = () => new Response("x".repeat(6 * 1024 * 1024));
  expect(await error()).toBe("medium_failed");
  w.feed = () => feed();
  expect(await error()).toBe("medium_empty");
  expect(await error("linkedin.com/in/ada")).toBe("medium_profile_only");
  expect(w.calls.some((c) => c.url.includes("169.254"))).toBe(false);
  expect(await see()).toMatchObject({ links: [], sources: [] });
});

test("the assistant can look up articles and links", async () => {
  const { add, approve } = await owner();
  w.feed = () => feed(item("Stop Polling", URL1, HTML));
  await add("medium.com/@ada", "public", true);
  await approve("public");
  const read: string[] = [];
  w.say = (_, messages) => {
    const tools = messages.filter((m) => m.getType() === "tool");
    if (tools.length < 2) return new AIMessage({ content: "", tool_calls: [{ name: tools.length ? "list_publications" : "get_profile", args: {}, id: `t${tools.length}` }] });
    read.push(...tools.map((m) => m.text));
    return "They write at https://medium.com/@ada.";
  };
  const v = new Browser();
  await (await v.post("/api/chat", { text: "Where do they write?", conversation: null })).text();
  expect(read[0]).toContain("https://medium.com/@ada");
  expect(read[1]).toContain(URL1);
});

test("sources elsewhere are read again by hand, on schedule and only when they changed", async () => {
  const { b, see, add } = await owner();
  w.gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }];
  w.gh.repos = [{ id: 10, full_name: "ada/loom", private: false, html_url: "https://github.com/ada/loom" }];
  w.details = { "ada/loom": { info: { description: "Pattern compiler" }, languages: { Go: 9 }, readme: "Loom compiles patterns." } };
  w.feed = () => feed(item("Stop Polling", URL1, HTML));
  let asked = 0;
  w.answer = () => { asked++; return []; };
  await add("medium.com/@ada", "public", true);
  await b.post("/api/repos/sync"); await b.put("/api/repos/10", { visibility: "public" }); await b.post("/api/knowledge/repos"); await w.api.knowledge.idle();
  expect(asked).toBe(2);
  const again = async (id: string | null = null) => { const r = await (await b.post("/api/knowledge/refresh", { id })).json(); await w.api.knowledge.idle(); return r; };
  expect((await b.json("/api/knowledge/feeds")).map((f: any) => [f.kind, f.title, f.lastAt])).toEqual([["medium", "medium.com/@ada", null], ["github", "GitHub", null]]);
  expect((await again()).map((r: any) => r.changed)).toEqual([0, 0]);
  expect(asked).toBe(2);
  expect((await see()).sources.map((s) => s.status)).toEqual(["ready", "ready"]);

  w.details["ada/loom"]!.readme = "Loom compiles patterns, and weaves.";
  w.feed = () => feed(item("Stop Polling", URL1, HTML), item("Second", "https://medium.com/@ada/second-2", "<p>More.</p>"));
  // Off until the owner chooses, then once per period.
  await w.api.refresh.tick();
  expect(asked).toBe(2);
  await b.put("/api/settings/refresh", { every: "day" });
  await w.api.refresh.tick(); await w.api.knowledge.idle();
  expect(asked).toBe(2);
  await w.db.query("UPDATE refreshes SET at = now() - interval '25 hours'");
  await w.api.refresh.tick(); await w.api.refresh.tick(); await w.api.knowledge.idle();
  expect(asked).toBe(4);
  expect((await see()).facts.every((f) => f.status === "proposed")).toBe(true);

  w.feed = () => new Response(null, { status: 404 });
  expect((await again()).map((r: any) => [r.changed, r.error])).toEqual([[0, "medium_not_found"], [0, null]]);
  expect(await again("link:999")).toEqual({ error: "not_found" });
  expect((await new Browser().post("/api/knowledge/refresh", { id: null })).status).toBe(401);
});

test("two accounts at one site are told apart", () => {
  const links = ["https://instagram.com/ada", "https://instagram.com/engine.travels", "https://medium.com/@ada"].map((u) => readLink(u)!);
  expect(linkNames(links).map((l) => l.name)).toEqual(["Instagram (ada)", "Instagram (engine.travels)", "Medium"]);
  const medium = ["https://ada.medium.com", "https://grace.medium.com"].map((u) => readLink(u)!);
  expect(linkNames(medium).map((l) => l.name)).toEqual(["Medium (ada)", "Medium (grace)"]);
});
