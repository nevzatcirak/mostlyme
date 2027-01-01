import { instagramAccount } from "../shared/links.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const VERSION = "v26.0", RENEW = "https://graph.instagram.com/refresh_access_token";
/** Posts to know about, and how many of the newest get their numbers looked up. Each of those is one request. */
const PAGES = 3, PER_PAGE = 100, MEASURED = 50, AT_ONCE = 5, DAY = 86_400;
/** How many posts have their comments read, how many of each, and how many days are filled in at first and looked at again later. Numbers can arrive two days late. */
const DISCUSSED = 25, COMMENTS = 50, FIRST_DAYS = 30, LATE_DAYS = 3;
const BASIC = ["views", "reach", "saved", "shares"];
/** Names of our own for what only the owner sees of a post. */
const DETAIL: Record<string, [name: string, value?: (n: number) => number]> = {
  total_interactions: ["interactions"], reposts: ["reposts"], follows: ["follows"], profile_visits: ["profileVisits"],
  ig_reels_avg_watch_time: ["avgWatchSeconds", (ms) => Math.round(ms / 100) / 10], reels_skip_rate: ["skipRate"],
};
type Value = { name: string; values?: { value?: number }[]; total_value?: { value?: number; breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } };
/** Nothing that only adds to the picture may stop the rest from being read. A token that ended does. */
const unlessEnded = (e: unknown) => { if (!(e instanceof Problem) || e.code === "instagram_token") throw e; return null; };
/** Meta hands out two kinds: one for the Instagram account itself, and, for newer apps, one of a business that the account belongs to. Both read the same things, at different addresses. */
const ofBusiness = (token: string) => token.startsWith("EAA");
const secretOf = (link: string) => `instagram.${link}`;

type Media = { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number };

type Measured = { stats: Record<string, number>; detail: Record<string, number> };

/**
 * Reads the owner's own Instagram account with a token they made for it. Read-only, no model involved.
 * Who sees what is decided per link: that the account exists, what was shared there, and its numbers.
 */
export class Instagram {
  constructor(private store: Store, private http: typeof fetch) {}

  /** The token has to belong to the account the link names, so nobody else's numbers end up under it. */
  async connect(link: string, token: string, actor: string) {
    const [row] = await this.store.db.query("SELECT url FROM links WHERE id = $1", [link]);
    if (!row) throw new Problem(404, "not_found");
    const account = instagramAccount(row.url);
    if (!account) throw new Problem(400, "instagram_profile_only");
    await this.me(token, account);
    await this.store.db.tx(async (q) => {
      await this.store.setSecret(secretOf(link), token, q);
      // It may be close to its 60 days already. A token can be renewed once it is a day old.
      const [known] = await q.query("UPDATE accounts SET renew_at = now() + interval '2 days' WHERE link_id = $1 RETURNING link_id", [link]);
      if (!known) {
        await q.query("INSERT INTO accounts (link_id, renew_at) VALUES ($1, now() + interval '2 days')", [link]);
        // A new connection starts private, whatever was chosen for an earlier one.
        await q.query("UPDATE links SET posts_visibility = 'hidden', stats_visibility = 'hidden' WHERE id = $1", [link]);
      }
      await this.store.audit(actor, "account.connected", { link: row.url }, q);
    });
  }

  /** Forgets the token and everything read with it. The link stays. */
  async disconnect(link: string, actor: string) {
    await this.store.db.tx(async (q) => {
      // The secret first, as everywhere, so that two changes at once wait for each other.
      await this.store.setSecret(secretOf(link), null, q);
      const [row] = await q.query("DELETE FROM accounts a USING links l WHERE a.link_id = $1 AND l.id = a.link_id RETURNING l.url", [link]);
      if (!row) throw new Problem(404, "not_found");
      await q.query("DELETE FROM refreshes WHERE id = $1", [`link:${link}`]);
      await this.store.audit(actor, "account.disconnected", { link: row.url }, q);
    });
  }

  /** Brings posts and numbers up to date. Says how many posts are new. */
  async read(link: string) {
    const [[account], token] = await Promise.all([this.store.db.query("SELECT a.connection, a.filled, l.url FROM accounts a JOIN links l ON l.id = a.link_id WHERE a.link_id = $1", [link]), this.store.secret(secretOf(link))]);
    if (!account || !token) throw new Problem(400, "instagram_token");
    const me = await this.me(token, instagramAccount(account.url)!), user = String(me.user_id ?? me.id);
    const { media, complete, captions } = await this.media(token, user);
    const month = await this.month(token, user);
    const numbers = month ? await this.numbers(token, media.slice(0, MEASURED)) : new Map<string, Measured>();
    const { days, whole } = month ? await this.days(token, user, account.filled ? LATE_DAYS : FIRST_DAYS) : { days: [], whole: false };
    const audience = month ? await this.audience(token, user) : {};
    const comments = await this.comments(token, media, me.username!);
    return this.store.db.tx(async (q) => {
      const [known] = await q.query("UPDATE accounts SET profile = $2::jsonb, insights = $3, audience = accounts.audience || $5::jsonb, filled = filled OR $6, read_at = now() WHERE link_id = $1 AND connection = $4 RETURNING link_id", [link,
        JSON.stringify({ username: me.username, name: me.name ?? "", followers: me.followers_count ?? null, following: me.follows_count ?? null, posts: me.media_count ?? null, comments: !!comments, ...(month ?? {}) }), !!month, account.connection, JSON.stringify(audience), whole]);
      // Disconnected in the meantime, perhaps connected anew.
      if (!known) return 0;
      let fresh = 0;
      for (const m of media) {
        const stats = { ...(m.like_count !== undefined && { likes: m.like_count }), ...(m.comments_count !== undefined && { comments: m.comments_count }), ...numbers.get(m.id)?.stats };
        const kind = m.media_product_type === "REELS" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "album" : m.media_type === "VIDEO" ? "video" : "photo";
        const [row] = await q.query(
          `INSERT INTO posts (link_id, post_id, url, kind, caption, at, stats, detail) VALUES ($1, $2, $3, $4, coalesce($5, ''), $6, $7::jsonb, $8::jsonb)
           ON CONFLICT (link_id, post_id) DO UPDATE SET url = excluded.url, kind = excluded.kind, caption = coalesce($5, posts.caption), stats = posts.stats || excluded.stats, detail = posts.detail || excluded.detail RETURNING xmax = 0 AS fresh`,
          [link, m.id, m.permalink, kind, captions ? (m.caption ?? "").slice(0, 2200) : null, m.timestamp, JSON.stringify(stats), JSON.stringify(numbers.get(m.id)?.detail ?? {})]);
        if (row!.fresh) fresh++;
        if (numbers.has(m.id)) await q.query("INSERT INTO post_days (link_id, post_id, day, stats) VALUES ($1, $2, (now() AT TIME ZONE 'utc')::date, $3::jsonb) ON CONFLICT (link_id, post_id, day) DO UPDATE SET stats = post_days.stats || excluded.stats", [link, m.id, JSON.stringify(stats)]);
      }
      // Deleted there means gone here. What is older than the pages read stays.
      await q.query("DELETE FROM posts WHERE link_id = $1 AND NOT post_id = ANY($2::text[]) AND ($3 OR at >= $4::timestamptz)", [link, media.map((m) => m.id), complete, media.at(-1)?.timestamp ?? null]);
      for (const d of days) await q.query("INSERT INTO account_days (link_id, day, numbers) VALUES ($1, $2, $3::jsonb) ON CONFLICT (link_id, day) DO UPDATE SET numbers = account_days.numbers || excluded.numbers", [link, d.day, JSON.stringify(d.numbers)]);
      if (me.followers_count !== undefined) await q.query("INSERT INTO account_days (link_id, day, followers) VALUES ($1, (now() AT TIME ZONE 'utc')::date, $2) ON CONFLICT (link_id, day) DO UPDATE SET followers = excluded.followers", [link, me.followers_count]);
      // Comments of posts that are no longer looked at would stay for ever, also when they were deleted.
      if (comments) await q.query("DELETE FROM comments WHERE link_id = $1 AND NOT post_id = ANY($2::text[])", [link, media.slice(0, DISCUSSED).map((m) => m.id)]);
      for (const [post, list] of comments ?? []) {
        await q.query("DELETE FROM comments WHERE link_id = $1 AND post_id = $2", [link, post]);
        for (const c of list) await q.query("INSERT INTO comments (link_id, post_id, comment_id, text, likes, at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (link_id, comment_id) DO NOTHING", [link, post, c.id, c.text, c.likes, c.at]);
      }
      await q.query("DELETE FROM post_days WHERE link_id = $1 AND day < now() - interval '400 days'", [link]);
      return fresh;
    });
  }

  /** Tokens end after 60 days unless they are renewed. Runs whether or not a schedule is set. */
  async keep() {
    const due = await this.store.db.query("UPDATE accounts SET renew_at = now() + interval '1 day' WHERE renew_at < now() RETURNING link_id::text AS id");
    for (const { id } of due) {
      try {
        const token = await this.store.secret(secretOf(id));
        if (!token) continue;
        // That of a business has no end, or needs its app to renew it.
        if (ofBusiness(token)) { await this.store.db.query("UPDATE accounts SET renew_at = now() + interval '30 days' WHERE link_id = $1", [id]); continue; }
        const { access_token } = await this.get<{ access_token?: string }>(RENEW, { grant_type: "ig_refresh_token", access_token: token });
        if (!access_token) throw new Problem(502, "instagram_failed");
        await this.store.db.tx(async (q) => {
          // Not when the owner disconnected or pasted another one in the meantime.
          const [row] = await q.query("SELECT sealed FROM secrets WHERE name = $1 FOR UPDATE", [secretOf(id)]);
          if (!row || this.store.open(secretOf(id), row.sealed) !== token) return;
          await this.store.setSecret(secretOf(id), access_token, q);
          await q.query("UPDATE accounts SET renew_at = now() + interval '30 days' WHERE link_id = $1", [id]);
        });
      } catch (e) { console.error(`Instagram token of link ${id} was not renewed: ${e instanceof Problem ? e.code : "internal"}`); }
    }
  }

  private async me(token: string, account: string) {
    type Me = { id?: string; user_id?: string | number; username?: string; name?: string; followers_count?: number; follows_count?: number; media_count?: number };
    const fields = "username,name,followers_count,follows_count,media_count";
    let found: Me | undefined;
    if (ofBusiness(token)) {
      // A business can hold several accounts. Ask the business itself, then the pages of a person.
      let all = await this.every<Me>("/me/assigned_instagram_accounts", `id,${fields}`, token);
      if (!all.length) all = (await this.every<{ instagram_business_account?: Me }>("/me/accounts", `instagram_business_account{id,${fields}}`, token)).flatMap((p) => p.instagram_business_account ?? []);
      if (!all.length) throw new Problem(502, "instagram_permission");
      found = all.find((a) => a.username?.toLowerCase() === account);
      if (!found) throw new Problem(409, "instagram_other_account");
    } else {
      const me = await this.get<Me & { data?: Me[] }>("/me", { fields: `user_id,${fields}`, access_token: token });
      found = me.data?.[0] ?? me;
    }
    if (!found.username || !/^\d+$/.test(String(found.user_id ?? found.id))) throw new Problem(502, "instagram_failed");
    if (found.username.toLowerCase() !== account) throw new Problem(409, "instagram_other_account");
    return found;
  }

  /** All entries of a list, as far as the token may read it. */
  private async every<T>(path: string, fields: string, token: string) {
    const all: T[] = [];
    for (let page = 0, after = ""; page < 10; page++) {
      const found = await this.get<{ data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(path, { fields, limit: "100", ...(after && { after }), access_token: token }).catch(unlessEnded);
      all.push(...(found?.data ?? []));
      after = found?.paging?.cursors?.after ?? "";
      if (!found?.paging?.next || !after) break;
    }
    return all;
  }

  private async media(token: string, user: string) {
    const basic = "id,media_type,permalink,timestamp,like_count,comments_count";
    let fields = `${basic},caption,media_product_type`, after = "";
    const media: Media[] = [];
    for (let page = 0; page < PAGES; page++) {
      const load = () => this.get<{ data?: Media[]; paging?: { cursors?: { after?: string }; next?: string } }>(`/${user}/media`, { fields, limit: String(PER_PAGE), ...(after && { after }), access_token: token });
      // The reference lists two of the fields for the other kind of login only, so do without them if refused.
      const found = await load().catch((e) => { if (page || !(e instanceof Problem) || e.code !== "instagram_failed") throw e; fields = basic; return load(); });
      media.push(...(found.data ?? []).filter((m) => m.id && m.timestamp && /^https:\/\/www\.instagram\.com\//.test(m.permalink ?? "")));
      after = found.paging?.cursors?.after ?? "";
      if (!found.paging?.next || !after) return { media, complete: true, captions: fields !== basic };
    }
    return { media, complete: false, captions: fields !== basic };
  }

  /** Views and reach of the last 30 days, or null when the token may not read numbers. */
  private async month(token: string, user: string) {
    const until = Math.floor(Date.now() / 1000);
    try {
      const { data } = await this.get<{ data?: { name: string; total_value?: { value?: number } }[] }>(`/${user}/insights`, { metric: "views,reach", period: "day", metric_type: "total_value", since: String(until - 30 * DAY), until: String(until), access_token: token });
      const value = (name: string) => data?.find((d) => d.name === name)?.total_value?.value ?? null;
      return { monthViews: value("views"), monthReach: value("reach") };
    } catch (e) {
      if (e instanceof Problem && e.code === "instagram_permission") return null;
      if (e instanceof Problem && e.code === "instagram_failed") return { monthViews: null, monthReach: null };
      throw e;
    }
  }

  /** A post without numbers, such as a very old one, is no failure. Neither is reaching the limit: the rest keeps the numbers it had. */
  private async numbers(token: string, media: Media[]) {
    const found = new Map<string, Measured>();
    const load = async (m: Media, metrics: string[]) => (await this.get<{ data?: Value[] }>(`/${encodeURIComponent(m.id)}/insights`, { metric: metrics.join(","), access_token: token })).data ?? [];
    let full = false;
    for (let i = 0; i < media.length && !full; i += AT_ONCE) {
      await Promise.all(media.slice(i, i + AT_ONCE).map(async (m) => {
        const more = m.media_type === "CAROUSEL_ALBUM" ? [] : m.media_product_type === "REELS" ? ["total_interactions", "reposts", "ig_reels_avg_watch_time", "reels_skip_rate"] : ["total_interactions", "reposts", "follows", "profile_visits"];
        try {
          // One metric that this post does not have refuses them all, so ask for the common ones then.
          const data = await load(m, [...BASIC, ...more]).catch((e) => { if (!more.length || !(e instanceof Problem) || !["instagram_failed", "instagram_permission"].includes(e.code)) throw e; return load(m, BASIC); });
          const measured: Measured = { stats: {}, detail: {} };
          for (const d of data) {
            const value = d.values?.[0]?.value ?? d.total_value?.value;
            if (typeof value !== "number") continue;
            if (BASIC.includes(d.name)) measured.stats[d.name] = value;
            else if (DETAIL[d.name]) { const [name, as] = DETAIL[d.name]!; measured.detail[name] = as ? as(value) : value; }
          }
          found.set(m.id, measured);
        } catch (e) { unlessEnded(e); if ((e as Problem).code === "instagram_limit") full = true; }
      }));
    }
    return found;
  }

  /** The account day by day. Days end at midnight UTC, and today is left for tomorrow. */
  private async days(token: string, user: string, count: number) {
    const today = Math.floor(Date.now() / 1000 / DAY) * DAY, found: { day: string; numbers: Record<string, number> }[] = [];
    for (let i = count; i > 0; i--) {
      const since = today - i * DAY;
      const res = await this.get<{ data?: Value[] }>(`/${user}/insights`, { metric: "views,reach,total_interactions,likes,comments,saves,shares", period: "day", metric_type: "total_value", since: String(since), until: String(since + DAY), access_token: token }).catch(unlessEnded);
      // Refused once, refused for every day.
      if (!res) return { days: found, whole: false };
      const numbers = Object.fromEntries((res.data ?? []).flatMap((d) => (typeof d.total_value?.value === "number" ? [[d.name, d.total_value.value]] : [])));
      if (Object.keys(numbers).length) found.push({ day: new Date(since * 1000).toISOString().slice(0, 10), numbers });
    }
    return { days: found, whole: true };
  }

  /** Who follows, and how much of the reach went to people who do not. Instagram keeps this back for accounts with fewer than 100 followers. */
  private async audience(token: string, user: string) {
    const ask = async (query: Record<string, string>) => {
      const res = await this.get<{ data?: Value[] }>(`/${user}/insights`, { metric_type: "total_value", access_token: token, ...query }).catch(unlessEnded);
      return (res?.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? []).flatMap((x) => (x.dimension_values?.[0] && typeof x.value === "number" ? [{ name: x.dimension_values[0], value: x.value }] : [])).sort((a, b) => b.value - a.value);
    };
    const until = Math.floor(Date.now() / 1000), audience: Record<string, { name: string; value: number }[]> = {};
    for (const breakdown of ["age", "gender", "country", "city"]) {
      const list = await ask({ metric: "follower_demographics", period: "lifetime", timeframe: "last_30_days", breakdown });
      if (list.length) audience[breakdown] = list.slice(0, 15);
    }
    const reach = await ask({ metric: "reach", period: "day", breakdown: "follow_type", since: String(until - 30 * DAY), until: String(until) });
    if (reach.length) audience.reachLast30Days = reach;
    return audience;
  }

  /** What people wrote under the newest posts, without who wrote it. Null when the token may not read comments. */
  private async comments(token: string, media: Media[], own: string) {
    const found = new Map<string, { id: string; text: string; likes: number | null; at: string | null }[]>();
    type Comment = { id?: string; text?: string; username?: string; like_count?: number; timestamp?: string };
    for (const m of media.slice(0, DISCUSSED)) {
      if (m.comments_count === 0) { found.set(m.id, []); continue; }
      try {
        const { data } = await this.get<{ data?: Comment[] }>(`/${encodeURIComponent(m.id)}/comments`, { fields: "id,text,username,like_count,timestamp", limit: String(COMMENTS), access_token: token });
        found.set(m.id, (data ?? []).filter((c) => c.id && c.text && c.username?.toLowerCase() !== own.toLowerCase())
          .map((c) => ({ id: c.id!, text: c.text!.replace(/@[\p{L}\p{N}_.]+/gu, "@…").slice(0, 1000), likes: c.like_count ?? null, at: c.timestamp ?? null })));
      } catch (e) {
        unlessEnded(e);
        if ((e as Problem).code === "instagram_permission") return null;
        if ((e as Problem).code === "instagram_limit") break;
      }
    }
    return found;
  }

  /** The address holds the token, so it never reaches an error or a log. */
  private async get<T>(address: string, query: Record<string, string>): Promise<T> {
    let res: Response, body: any;
    try {
      const host = address.startsWith("/") ? `https://graph.${ofBusiness(query.access_token!) ? "facebook" : "instagram"}.com/${VERSION}` : "";
      res = await this.http(`${host}${address}?${new URLSearchParams(query)}`, { redirect: "error", signal: AbortSignal.timeout(20_000) });
      body = await res.json();
    } catch { throw new Problem(502, "instagram_failed"); }
    if (res.ok && !body?.error) return body as T;
    const code = Number(body?.error?.code);
    throw new Problem(502, code === 190 ? "instagram_token" : code === 10 || (code >= 200 && code < 300) ? "instagram_permission" : [4, 17, 32, 613].includes(code) || res.status === 429 ? "instagram_limit" : "instagram_failed");
  }
}
