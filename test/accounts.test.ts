import { AIMessage } from "@langchain/core/messages";
import { expect, test } from "vitest";
import { Reader } from "../src/server/reader.js";
import { instagramAccount } from "../src/shared/links.js";
import type { Knowledge } from "../src/shared/schema.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

const TOKEN = "IGtoken-" + "a".repeat(30);
const post = (n: number, over: object = {}) => ({ id: String(100 + n), caption: `Trip ${n}`, media_type: "IMAGE", media_product_type: "FEED", permalink: `https://www.instagram.com/p/T${n}/`, timestamp: `2026-0${n}-01T10:00:00+0000`, like_count: n, comments_count: 0, ...over });
const views: Record<string, number> = { "101": 900, "102": 50, "103": 400 };
const refuse = (code: number) => Response.json({ error: { code, message: "no" } }, { status: 400 });
const travel = (media = [post(3), post(2), post(1)]) => (path: string, q: URLSearchParams) => {
  if (path === "/me") return Response.json({ user_id: "17", username: "WovenRoads", name: "Woven Roads", followers_count: 1200, follows_count: 3, media_count: media.length });
  if (path === "/17/media") return Response.json({ data: media });
  if (path === "/17/insights") return Response.json({ data: [{ name: "views", total_value: { value: 5000 } }, { name: "reach", total_value: { value: 2100 } }] });
  if (path === "/refresh_access_token") return Response.json({ access_token: TOKEN + "-new", expires_in: 5184000 });
  const id = /^\/(\d+)\/insights$/.exec(path)?.[1];
  return id && q.get("access_token") ? Response.json({ data: [{ name: "views", values: [{ value: views[id] }] }] }) : refuse(100);
};

async function site() {
  const b = await new Browser().own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "m1" }, fast: null, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: true, contact: "", contactVisibility: "hidden" });
  await b.post("/api/knowledge/links", { address: "instagram.com/wovenroads/", visibility: "hidden" });
  const link = async () => ((await b.json("/api/knowledge")) as Knowledge).links[0]!;
  const connect = async (token = TOKEN) => b.put(`/api/knowledge/links/${(await link()).id}/account`, { token });
  const show = async (change: object) => b.put(`/api/knowledge/links/${(await link()).id}`, change);
  const as = (rank: 1 | 2 | 3 | 9) => new Reader(w.api.store, rank);
  return { b, link, connect, show, as };
}

test("only a profile is an account", () => {
  expect(["instagram.com/Woven.Roads/?igsh=x", "https://www.instagram.com/p/abc", "instagram.com/explore", "instagram.com/a/b", "x.com/ada"].map(instagramAccount)).toEqual(["woven.roads", null, null, null, null]);
});

test("that an account exists, its posts and its numbers are decided on one by one", async () => {
  const { link, connect, show, as } = await site();
  w.insta = travel();
  expect(await (await connect()).json()).toMatchObject({ changed: 3, error: null });
  expect(await link()).toMatchObject({ visibility: "hidden", posts: "hidden", stats: "hidden", account: { followers: 1200, posts: 3, monthViews: 5000, insights: true, error: null } });

  // The owner sees everything, private or not. Everybody else nothing.
  expect(await as(9).accounts()).toMatchObject([{ connected: true, visibleTo: { account: "hidden", posts: "hidden", numbers: "hidden" }, numbers: { followers: 1200, viewsLast30Days: 5000 } }]);
  expect((await as(9).posts({ sort: "views" })).map((p) => p.numbers!.views)).toEqual([900, 400, 50]);
  const all = (await as(9).posts()).map((p) => p.address);
  expect([...(await as(9).posts({ limit: 2 })), ...(await as(9).posts({ limit: 2, skip: 2 }))].map((p) => p.address)).toEqual(all);
  await w.db.query("UPDATE posts SET stats = stats || jsonb_build_object('likes', CASE post_id WHEN $1 THEN 99 ELSE 1 END)", [(await w.db.query("SELECT post_id FROM posts ORDER BY at LIMIT 1"))[0]!.post_id]);
  expect((await as(9).posts({ sort: "likes", limit: 1 }))[0]!.address).toBe(all.at(-1));
  for (const rank of [1, 2, 3] as const) expect([await as(rank).accounts(), await as(rank).posts()]).toEqual([[], []]);

  // A part is never more open than the account.
  await show({ posts: "public", stats: "public" });
  expect([await as(1).accounts(), await as(1).posts()]).toEqual([[], []]);

  await show({ visibility: "public", posts: "hidden", stats: "hidden" });
  expect(await as(1).accounts()).toEqual([{ id: "1", site: "Instagram", address: "https://instagram.com/wovenroads" }]);
  expect(await as(3).posts()).toEqual([]);

  await show({ posts: "known", stats: "invited" });
  expect(await as(1).posts()).toEqual([]);
  expect(await as(1).hasMore()).toBe(true);
  const seen = await as(2).posts({ sort: "views" });
  // Not in the order of views either: that would tell.
  expect(seen.map((p) => p.text)).toEqual(["Trip 3", "Trip 2", "Trip 1"]);
  expect(JSON.stringify([seen, await as(2).accounts()])).not.toMatch(/numbers|views|likes|visibleTo/);
  expect((await as(3).posts({ sort: "views" })).map((p) => p.text)).toEqual(["Trip 1", "Trip 3", "Trip 2"]);
  expect((await new Browser().json("/api/status")).visitor.posts).toEqual([]);
  await show({ posts: "public" });
  expect((await new Browser().json("/api/status")).visitor.posts[0]).toEqual({ site: "Instagram", url: "https://www.instagram.com/p/T3/" });
});

test("a token of another account, a bad one and a stranger are refused, and the token never leaves", async () => {
  const { b, link, connect } = await site();
  expect(await (await connect()).json()).toEqual({ error: "instagram_token" });
  w.insta = (path, q) => (path === "/me" ? Response.json({ user_id: "9", username: "somebody" }) : travel()(path, q));
  expect(await (await connect()).json()).toEqual({ error: "instagram_other_account" });
  expect((await link()).account).toBeNull();
  w.insta = travel();
  await connect();
  expect(JSON.stringify([await b.json("/api/knowledge"), await b.json("/api/audit"), await b.json("/api/knowledge/feeds"), await w.db.query("SELECT * FROM secrets")])).not.toContain(TOKEN);
  const stranger = new Browser();
  expect((await stranger.put("/api/knowledge/links/1/account", { token: TOKEN })).status).toBe(401);
  expect((await stranger.go("/api/knowledge/links/1/account", { method: "DELETE" })).status).toBe(401);
});

test("reading again takes what changed, drops what was deleted and keeps numbers it cannot get", async () => {
  const { b, connect, as } = await site();
  w.insta = travel();
  await connect();
  w.insta = (path, q) => (/^\/\d{3}\/insights/.test(path) ? refuse(100) : travel([post(4), post(3, { caption: "Trip 3, edited" }), post(1)])(path, q));
  expect(await (await b.post("/api/knowledge/refresh", { id: "link:1" })).json()).toMatchObject([{ changed: 1 }]);
  expect((await as(9).posts()).map((p) => [p.text, p.numbers!.views])).toEqual([["Trip 4", undefined], ["Trip 3, edited", 400], ["Trip 1", 900]]);
  // Without permission for numbers the posts still come.
  w.insta = (path, q) => (path.endsWith("/insights") ? refuse(10) : travel()(path, q));
  expect((await b.post("/api/knowledge/refresh", { id: "link:1" })).status).toBe(200);
  expect(((await b.json("/api/knowledge")) as Knowledge).links[0]!.account).toMatchObject({ insights: false, followers: 1200 });
  w.insta = () => refuse(190);
  expect(await (await b.post("/api/knowledge/refresh", { id: "link:1" })).json()).toEqual({ error: "instagram_token" });
  expect(((await b.json("/api/knowledge")) as Knowledge).links[0]!.account).toMatchObject({ error: "instagram_token" });
  await b.go("/api/knowledge/links/1/account", { method: "DELETE" });
  expect([await w.db.query("SELECT 1 FROM posts"), await w.db.query("SELECT 1 FROM secrets WHERE name LIKE 'instagram%'"), await b.json("/api/knowledge/feeds")]).toEqual([[], [], []]);
  expect(((await b.json("/api/knowledge")) as Knowledge).links).toHaveLength(1);
});

test("a new connection starts private again, a new token for the same one does not", async () => {
  const { b, connect, show, link, as } = await site();
  w.insta = travel();
  await connect(); await show({ visibility: "public", posts: "public", stats: "public" });
  await connect(TOKEN + "b");
  expect(await link()).toMatchObject({ visibility: "public", posts: "public", stats: "public" });
  // The id may be typed with a zero in front, and is still the same link.
  await b.go("/api/knowledge/links/01/account", { method: "DELETE" });
  expect(await w.api.store.secret("instagram.1")).toBeNull();
  await connect();
  expect(await link()).toMatchObject({ visibility: "public", posts: "hidden", stats: "hidden" });
  expect(await as(1).posts()).toEqual([]);

  // A reading that began before it was disconnected leaves the new connection alone.
  let again = false;
  w.during = async (url) => { if (!again && url.includes("/17/media")) { again = true; await b.go("/api/knowledge/links/1/account", { method: "DELETE" }); await connect(); w.insta = travel([post(1)]); } };
  await b.post("/api/knowledge/refresh", { id: "link:1" });
  expect(await as(9).posts()).toHaveLength(3);
});

test("texts stay when Instagram does not give them, and one broken token does not stop the others", async () => {
  const { b, connect, as } = await site();
  w.insta = travel();
  await connect();
  w.insta = (path, q) => (q.get("fields")?.includes("caption") ? refuse(100) : travel([post(3, { caption: undefined })])(path, q));
  await b.post("/api/knowledge/refresh", { id: "link:1" });
  expect((await as(9).posts()).map((p) => p.text)).toEqual(["Trip 3"]);
  await b.post("/api/knowledge/links", { address: "instagram.com/other", visibility: "hidden" });
  w.insta = (path, q) => (path === "/me" ? Response.json({ user_id: "17", username: "other" }) : travel()(path, q));
  await b.put("/api/knowledge/links/2/account", { token: TOKEN });
  await w.db.query("UPDATE accounts SET renew_at = now() - interval '1 minute'");
  await w.db.query("UPDATE secrets SET sealed = 'broken' WHERE name = 'instagram.1'");
  await w.api.refresh.tick();
  expect(await w.api.store.secret("instagram.2")).toBe(TOKEN + "-new");
});

test("a token of a business works too, for the account the link names", async () => {
  const { connect, link } = await site();
  const business = "EAA" + "b".repeat(40), accounts = (...names: string[]) => Response.json({ data: names.map((username, i) => ({ id: String(17 + i), username, followers_count: 7 })) });
  w.insta = (path, q) => (path === "/me/assigned_instagram_accounts" ? accounts("WovenRoads", "another") : path === "/me" ? refuse(100) : travel()(path, q));
  expect(await (await connect(business)).json()).toMatchObject({ changed: 3, error: null });
  expect((await link()).account).toMatchObject({ followers: 7 });
  expect(w.calls.filter((c) => c.url.includes("graph.")).every((c) => c.url.startsWith("https://graph.facebook.com/v26.0/"))).toBe(true);
  await w.db.query("UPDATE accounts SET renew_at = now() - interval '1 minute'");
  await w.api.refresh.tick();
  expect(w.calls.some((c) => c.url.includes("refresh_access_token"))).toBe(false);
  w.insta = (path) => (path === "/me/assigned_instagram_accounts" ? accounts("another") : refuse(100));
  expect(await (await connect(business)).json()).toEqual({ error: "instagram_other_account" });
  w.insta = (path) => (path === "/me/accounts" ? Response.json({ data: [{ instagram_business_account: { id: "17", username: "wovenroads" } }] }) : path.startsWith("/me") ? refuse(100) : travel()(path, new URLSearchParams()));
  expect((await connect(business)).status).toBe(200);
  w.insta = () => refuse(200);
  expect(await (await connect(business)).json()).toEqual({ error: "instagram_permission" });
});

test("the token is renewed before it ends, without a schedule, and goes with the link", async () => {
  const { b, connect } = await site();
  w.insta = travel();
  await connect();
  const renewals = () => w.calls.filter((c) => c.url.includes("refresh_access_token")).length;
  await w.api.refresh.tick();
  expect(renewals()).toBe(0);
  await w.db.query("UPDATE accounts SET renew_at = now() - interval '1 minute'");
  await w.api.refresh.tick(); await w.api.refresh.tick();
  expect(renewals()).toBe(1);
  expect(await w.api.store.secret("instagram.1")).toBe(TOKEN + "-new");
  await b.go("/api/knowledge/links/1", { method: "DELETE" });
  expect(await w.api.store.secret("instagram.1")).toBeNull();
});

test("the assistant gets a tool for posts only when this visitor may see some", async () => {
  const { connect, show } = await site();
  w.insta = travel();
  await connect();
  const offered: string[][] = [], read: string[] = [];
  w.say = (_m, messages, options) => {
    offered.push((options.tools ?? []).map((x: any) => x.name));
    const last = messages.at(-1)!;
    if (last.type === "tool") { read.push(last.text); return "They run a travel page."; }
    return offered.at(-1)!.includes("list_posts") ? new AIMessage({ content: "", tool_calls: [{ id: "1", name: "list_posts", args: { sort: "views" } }] }) : "Hello.";
  };
  const ask = async () => (await new Browser().post("/api/chat", { text: "What do they share?", conversation: null })).text();
  await show({ visibility: "public" });
  await ask();
  expect(offered.flat()).not.toContain("list_posts");
  await show({ posts: "public" });
  await ask();
  expect(read.join()).toContain("https://www.instagram.com/p/T3/");
  expect(read.join()).not.toMatch(/views|followers|visibleTo/);
});
