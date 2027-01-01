import { expect, test } from "vitest";
import { analyze, type PostRow } from "../src/server/analysis.js";
import { Reader } from "../src/server/reader.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

const now = new Date("2026-06-30T12:00:00Z");
const ago = (days: number, hour = 18) => { const d = new Date(now.getTime() - days * 86_400_000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
const row = (n: number, days: number, over: Partial<PostRow> = {}): PostRow => ({ url: `https://www.instagram.com/p/T${n}/`, kind: "photo", caption: `Trip ${n}`, at: ago(days), stats: { views: 100 * n, reach: 1000, saved: n, shares: 1 }, detail: {}, before: null, ...over });
const run = (posts: PostRow[], over = {}) => analyze({ posts, days: [], audience: {}, now, span: 30, zone: "UTC", ...over });

test("a period is compared with the one before, and posts are ranked by what they brought", () => {
  const r = run([row(1, 2), row(5, 5, { detail: { follows: 9 } }), row(3, 9, { kind: "reel", detail: { avgWatchSeconds: 6.5 } }), row(9, 40), row(7, 200)], {
    days: [{ day: "2026-06-01", followers: 100, numbers: { views: 10, reach: 5 } }, { day: "2026-06-20", followers: 130, numbers: { views: 30, reach: 9 } }, { day: "2026-05-20", followers: null, numbers: { views: 7 } }],
  });
  expect(r.period.published).toEqual({ posts: 3, medianViews: 300, medianSavesPer1000Reached: 3, medianSharesPer1000Reached: 1 });
  expect(r.before.published).toMatchObject({ posts: 1, medianViews: 900 });
  expect(r.period.account).toMatchObject({ daysKnown: 2, views: 40, followersGained: 30, medianDailyReach: 7, saves: null });
  expect(r.before.account).toMatchObject({ daysKnown: 1, views: 7, followersGained: null });
  expect(r.top.byViews.map((p) => p.text)).toEqual(["Trip 5", "Trip 3", "Trip 1"]);
  expect(r.top.byNewFollowers.map((p) => p.text)).toEqual(["Trip 5"]);
  expect(r.top.reelsByWatchTime.map((p) => p.text)).toEqual(["Trip 3"]);
  // Older than half a year says little about today.
  expect(Object.values(r.lastHalfYear.byKind).map((g) => g.posts)).toEqual([3, 1]);
});

test("what hardly anybody saw has no rate, what is unknown stays unknown, and hours are local", () => {
  const r = run([row(1, 2, { stats: { views: 12, reach: 20, saved: 19 } }), row(2, 3, { stats: {} }), row(3, 4, { before: 250 })], { zone: "Europe/Istanbul" });
  expect(r.top.bySavesPerReach.map((p) => p.text)).toEqual(["Trip 3"]);
  expect(r.period.published).toMatchObject({ posts: 3, medianViews: 156 });
  expect(r.lastHalfYear.byHour).toEqual({ "21-24": expect.objectContaining({ posts: 2 }) });
  expect(r.growingThisWeek.map((p) => p.viewsGained)).toEqual([50]);
  expect(run([]).period.published.medianViews).toBeNull();
});

test("steady growth looks steady, and small rates do not vanish", () => {
  const days = Array.from({ length: 61 }, (_, i) => ({ day: new Date(Date.parse("2026-06-30") - i * 86_400_000).toISOString().slice(0, 10), followers: 1000 - i * 10, numbers: i ? { views: 5 } : {} as Record<string, number> }));
  const rare = { stats: { views: 1, reach: 10_000, saved: 1 } };
  const r = run([row(1, 2, rare), row(2, 3, rare)], { days });
  expect([r.period.account, r.before.account].map((a) => [a.followersGained, a.daysKnown, a.views])).toEqual([[300, 30, 150], [300, 30, 150]]);
  expect(r.period.published.medianSavesPer1000Reached).toBe(0.1);
});

const refuse = (code: number) => Response.json({ error: { code, message: "no" } }, { status: 400 });
const value = (name: string, v: number) => ({ name, values: [{ value: v }] }), total = (name: string, v: number) => ({ name, total_value: { value: v } });
const split = (rows: [string, number][]) => ({ total_value: { breakdowns: [{ results: rows.map(([k, v]) => ({ dimension_values: [k], value: v })) }] } });
const recent = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
let views = 500;
const insta = (path: string, q: URLSearchParams): Response => {
  const metric = q.get("metric") ?? "";
  if (path === "/me") return Response.json({ user_id: "17", username: "wovenroads", followers_count: 1200, media_count: 3 });
  if (path === "/17/media") return Response.json({ data: [["101", "REELS", "VIDEO", 2], ["102", "FEED", "IMAGE", 3], ["103", "FEED", "CAROUSEL_ALBUM", 4]].map(([id, product, type, days]) => ({ id, caption: `Trip ${id}`, media_type: type, media_product_type: product, permalink: `https://www.instagram.com/p/${id}/`, timestamp: recent(days as number), like_count: 4, comments_count: id === "101" ? 3 : 0 })) });
  if (path === "/17/insights" && metric === "follower_demographics") return Response.json({ data: [split(q.get("breakdown") === "country" ? [["DE", 20], ["TR", 900]] : [])] });
  if (path === "/17/insights" && q.get("breakdown") === "follow_type") return Response.json({ data: [split([["FOLLOWER", 300], ["NON_FOLLOWER", 900]])] });
  if (path === "/17/insights") return Response.json({ data: [total("views", 70), total("reach", 40), total("saves", 2)] });
  if (path === "/101/comments") return Response.json({ data: [{ id: "1", text: "Where is this, @ada.example?", username: "stranger_one", like_count: 2, timestamp: recent(1) }, { id: "2", text: "Thanks!", username: "WovenRoads" }, { id: "3", text: "So pretty", username: "stranger_two", timestamp: recent(2) }] });
  // A photo does not know one of the metrics, so all of them are refused.
  if (path === "/102/insights" && metric.includes("profile_visits")) return refuse(100);
  if (/^\/10\d\/insights$/.test(path)) return Response.json({ data: [value("views", views), value("reach", 400), value("saved", 8), value("shares", 4), ...(metric.includes("watch") ? [value("ig_reels_avg_watch_time", 6540), value("reels_skip_rate", 31.5)] : [])] });
  return refuse(100);
};

async function connected() {
  const b = await new Browser().own();
  await b.post("/api/knowledge/links", { address: "instagram.com/wovenroads", visibility: "public" });
  w.insta = insta;
  views = 500;
  expect((await b.put("/api/knowledge/links/1/account", { token: "IGtoken-" + "a".repeat(30) })).status).toBe(200);
  await b.put("/api/knowledge/links/1", { posts: "public", stats: "public" });
  return b;
}

test("the owner gets the details, and nobody else does, however open the account is", async () => {
  await connected();
  const mine = new Reader(w.api.store, 9);
  const [a] = (await mine.analysis(null, 30, "UTC"))!;
  expect(a).toMatchObject({ site: "Instagram", mayReadNumbers: true, period: { account: { views: 2100, saves: 60, daysKnown: 30 }, published: { posts: 3, medianViews: 500, medianSavesPer1000Reached: 20 } } });
  expect(a!.audience).toEqual({ country: [{ name: "TR", value: 900 }, { name: "DE", value: 20 }], reachLast30Days: [{ name: "NON_FOLLOWER", value: 900 }, { name: "FOLLOWER", value: 300 }] });
  expect(a!.top.reelsByWatchTime[0]!.numbers).toMatchObject({ views: 500, avgWatchSeconds: 6.5, skipRate: 31.5 });
  // Without the writer, without names in it, and without the owner's own replies.
  expect((await mine.comments(null, 10))!.map((c) => c.text)).toEqual(["Where is this, @…?", "So pretty"]);
  expect(JSON.stringify(await w.db.query("SELECT * FROM comments"))).not.toMatch(/stranger|ada\.example/);

  for (const rank of [1, 2, 3] as const) {
    const other = new Reader(w.api.store, rank);
    expect([await other.analysis(null, 30, "UTC"), await other.comments(null, 10)]).toEqual([null, null]);
    expect(JSON.stringify([await other.posts(), await other.accounts()])).not.toMatch(/Watch|skip|audience|NON_FOLLOWER|interactions/);
  }
});

test("every day is noted without a schedule, and a post's growth shows a week later", async () => {
  await connected();
  const reads = () => w.calls.filter((c) => c.url.includes("/17/media")).length;
  await w.api.refresh.tick();
  expect(reads()).toBe(1);
  await w.db.query("UPDATE post_days SET day = day - 7");
  await w.db.query("UPDATE account_days SET followers = 1100 WHERE day = (now() AT TIME ZONE 'utc')::date - 7");
  await w.db.query("UPDATE refreshes SET at = now() - interval '1 day'");
  views = 800;
  await w.api.refresh.tick(); await w.api.refresh.tick();
  expect(reads()).toBe(2);
  const [a] = (await new Reader(w.api.store, 9).analysis("1", 30, "UTC"))!;
  expect(a!.growingThisWeek.map((p) => p.viewsGained)).toEqual([300, 300, 300]);
  expect(a!.period.account.followersGained).toBe(100);
});

test("a token without all permissions, or a reached limit, still brings the rest", async () => {
  const b = await connected();
  w.insta = (path, q) => (path.endsWith("/comments") ? refuse(10) : q.get("metric") === "follower_demographics" ? refuse(4) : /^\/10\d/.test(path) ? refuse(4) : insta(path, q));
  const res = await b.post("/api/knowledge/refresh", { id: "link:1" });
  expect(res.status).toBe(200);
  expect((await b.json("/api/knowledge")).links[0].account).toMatchObject({ comments: false, insights: true, error: null });
  const mine = new Reader(w.api.store, 9);
  expect((await mine.posts())[0]!.numbers!.views).toBe(500);
  expect(await mine.comments(null, 10)).toHaveLength(2);
  expect((await mine.analysis(null, 30, "UTC"))![0]!.audience).toHaveProperty("country");
  await b.go("/api/knowledge/links/1/account", { method: "DELETE" });
  for (const t of ["account_days", "post_days", "comments", "posts"]) expect(await w.db.query(`SELECT 1 FROM ${t}`)).toEqual([]);
});

test("the first 30 days are asked for until they are there, and old comments go", async () => {
  const b = await connected();
  const asked = () => w.calls.filter((c) => c.url.includes("total_interactions%2Clikes")).length;
  expect(asked()).toBe(30);
  await w.db.query("UPDATE accounts SET filled = false");
  w.insta = (path, q) => (q.get("metric")?.includes("total_interactions,likes") && asked() > 31 ? refuse(4) : insta(path, q));
  await b.post("/api/knowledge/refresh", { id: "link:1" });
  w.insta = insta;
  let before = asked();
  await b.post("/api/knowledge/refresh", { id: "link:1" });
  expect(asked() - before).toBe(30);
  before = asked();
  // A post nobody looks at any more.
  await w.db.query("INSERT INTO posts (link_id, post_id, url, kind, caption, at) VALUES (1, '9', 'https://www.instagram.com/p/9/', 'photo', '', now() - interval '1 year')");
  await w.db.query("INSERT INTO comments (link_id, post_id, comment_id, text) VALUES (1, '9', '99', 'Old')");
  w.insta = (path, q) => (path === "/17/media" ? insta(path, q).json().then((j: any) => Response.json({ ...j, paging: { next: "x", cursors: {} } })) as any : insta(path, q));
  await b.post("/api/knowledge/refresh", { id: "link:1" });
  expect(asked() - before).toBe(3);
  expect(await w.db.query("SELECT 1 FROM comments WHERE text = 'Old'")).toEqual([]);
  await w.db.query(`UPDATE post_days SET day = day - 7, stats = '{"views": 3000000000}'`);
  expect((await new Reader(w.api.store, 9).analysis(null, 30, "UTC"))![0]!.growingThisWeek).toEqual([]);
});
