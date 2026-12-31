import { instagramAccount } from "../shared/links.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const API = "https://graph.instagram.com/v26.0", RENEW = "https://graph.instagram.com/refresh_access_token";
/** Posts to know about, and how many of the newest get their numbers looked up. Each of those is one request. */
const PAGES = 3, PER_PAGE = 100, MEASURED = 50, AT_ONCE = 5, DAY = 86_400;
const secretOf = (link: string) => `instagram.${link}`;

type Media = { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number };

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
    const me = await this.me(token);
    if (me.username?.toLowerCase() !== account) throw new Problem(409, "instagram_other_account");
    await this.store.db.tx(async (q) => {
      await this.store.setSecret(secretOf(link), token, q);
      // It may be close to its 60 days already. A token can be renewed once it is a day old.
      await q.query("INSERT INTO accounts (link_id, renew_at) VALUES ($1, now() + interval '2 days') ON CONFLICT (link_id) DO UPDATE SET renew_at = excluded.renew_at", [link]);
      await this.store.audit(actor, "account.connected", { link: row.url }, q);
    });
  }

  /** Forgets the token and everything read with it. The link stays. */
  async disconnect(link: string, actor: string) {
    await this.store.db.tx(async (q) => {
      const [row] = await q.query("DELETE FROM accounts a USING links l WHERE a.link_id = $1 AND l.id = a.link_id RETURNING l.url", [link]);
      if (!row) throw new Problem(404, "not_found");
      await this.store.setSecret(secretOf(link), null, q);
      await q.query("DELETE FROM refreshes WHERE id = $1", [`link:${link}`]);
      await this.store.audit(actor, "account.disconnected", { link: row.url }, q);
    });
  }

  /** Brings posts and numbers up to date. Says how many posts are new. */
  async read(link: string) {
    const token = await this.store.secret(secretOf(link));
    if (!token) throw new Problem(400, "instagram_token");
    const me = await this.me(token);
    const { media, complete } = await this.media(token, String(me.user_id ?? me.id));
    const month = await this.month(token, String(me.user_id ?? me.id));
    const numbers = month ? await this.numbers(token, media.slice(0, MEASURED)) : new Map<string, object>();
    return this.store.db.tx(async (q) => {
      const [known] = await q.query("UPDATE accounts SET profile = $2::jsonb, insights = $3, read_at = now() WHERE link_id = $1 RETURNING link_id", [link,
        JSON.stringify({ username: me.username, name: me.name ?? "", followers: me.followers_count ?? null, following: me.follows_count ?? null, posts: me.media_count ?? null, ...(month ?? {}) }), !!month]);
      // Disconnected in the meantime.
      if (!known) return 0;
      let fresh = 0;
      for (const m of media) {
        const stats = { ...(m.like_count !== undefined && { likes: m.like_count }), ...(m.comments_count !== undefined && { comments: m.comments_count }), ...numbers.get(m.id) };
        const kind = m.media_product_type === "REELS" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "album" : m.media_type === "VIDEO" ? "video" : "photo";
        const [row] = await q.query(
          `INSERT INTO posts (link_id, post_id, url, kind, caption, at, stats) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (link_id, post_id) DO UPDATE SET url = excluded.url, kind = excluded.kind, caption = excluded.caption, stats = posts.stats || excluded.stats RETURNING xmax = 0 AS fresh`,
          [link, m.id, m.permalink, kind, (m.caption ?? "").slice(0, 2200), m.timestamp, JSON.stringify(stats)]);
        if (row!.fresh) fresh++;
      }
      // Deleted there means gone here. What is older than the pages read stays.
      await q.query("DELETE FROM posts WHERE link_id = $1 AND NOT post_id = ANY($2::text[]) AND ($3 OR at >= $4::timestamptz)", [link, media.map((m) => m.id), complete, media.at(-1)?.timestamp ?? null]);
      return fresh;
    });
  }

  /** Tokens end after 60 days unless they are renewed. Runs whether or not a schedule is set. */
  async keep() {
    const due = await this.store.db.query("UPDATE accounts SET renew_at = now() + interval '1 day' WHERE renew_at < now() RETURNING link_id::text AS id");
    for (const { id } of due) {
      const token = await this.store.secret(secretOf(id));
      if (!token) continue;
      try {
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

  private async me(token: string) {
    type Me = { id?: string; user_id?: string | number; username?: string; name?: string; followers_count?: number; follows_count?: number; media_count?: number };
    const me = await this.get<Me & { data?: Me[] }>(`${API}/me`, { fields: "user_id,username,name,followers_count,follows_count,media_count", access_token: token });
    const found = me.data?.[0] ?? me;
    if (!found.username || !/^\d+$/.test(String(found.user_id ?? found.id))) throw new Problem(502, "instagram_failed");
    return found;
  }

  private async media(token: string, user: string) {
    const basic = "id,media_type,permalink,timestamp,like_count,comments_count";
    let fields = `${basic},caption,media_product_type`, after = "";
    const media: Media[] = [];
    for (let page = 0; page < PAGES; page++) {
      const load = () => this.get<{ data?: Media[]; paging?: { cursors?: { after?: string }; next?: string } }>(`${API}/${user}/media`, { fields, limit: String(PER_PAGE), ...(after && { after }), access_token: token });
      // The reference lists two of the fields for the other kind of login only, so do without them if refused.
      const found = await load().catch((e) => { if (page || !(e instanceof Problem) || e.code !== "instagram_failed") throw e; fields = basic; return load(); });
      media.push(...(found.data ?? []).filter((m) => m.id && m.timestamp && /^https:\/\/www\.instagram\.com\//.test(m.permalink ?? "")));
      after = found.paging?.cursors?.after ?? "";
      if (!found.paging?.next || !after) return { media, complete: true };
    }
    return { media, complete: false };
  }

  /** Views and reach of the last 30 days, or null when the token may not read numbers. */
  private async month(token: string, user: string) {
    const until = Math.floor(Date.now() / 1000);
    try {
      const { data } = await this.get<{ data?: { name: string; total_value?: { value?: number } }[] }>(`${API}/${user}/insights`, { metric: "views,reach", period: "day", metric_type: "total_value", since: String(until - 30 * DAY), until: String(until), access_token: token });
      const value = (name: string) => data?.find((d) => d.name === name)?.total_value?.value ?? null;
      return { monthViews: value("views"), monthReach: value("reach") };
    } catch (e) {
      if (e instanceof Problem && e.code === "instagram_permission") return null;
      if (e instanceof Problem && e.code === "instagram_failed") return { monthViews: null, monthReach: null };
      throw e;
    }
  }

  /** A post without numbers, such as a very old one, is no failure. */
  private async numbers(token: string, media: Media[]) {
    const found = new Map<string, object>();
    for (let i = 0; i < media.length; i += AT_ONCE) {
      await Promise.all(media.slice(i, i + AT_ONCE).map(async ({ id }) => {
        try {
          const { data } = await this.get<{ data?: { name: string; values?: { value?: number }[]; total_value?: { value?: number } }[] }>(`${API}/${encodeURIComponent(id)}/insights`, { metric: "views,reach,saved,shares", access_token: token });
          found.set(id, Object.fromEntries((data ?? []).flatMap((d) => { const v = d.values?.[0]?.value ?? d.total_value?.value; return typeof v === "number" ? [[d.name, v]] : []; })));
        } catch (e) { if (!(e instanceof Problem) || !["instagram_failed", "instagram_permission"].includes(e.code)) throw e; }
      }));
    }
    return found;
  }

  /** The address holds the token, so it never reaches an error or a log. */
  private async get<T>(address: string, query: Record<string, string>): Promise<T> {
    let res: Response, body: any;
    try {
      res = await this.http(`${address}?${new URLSearchParams(query)}`, { redirect: "error", signal: AbortSignal.timeout(20_000) });
      body = await res.json();
    } catch { throw new Problem(502, "instagram_failed"); }
    if (res.ok && !body?.error) return body as T;
    const code = Number(body?.error?.code);
    throw new Problem(502, code === 190 ? "instagram_token" : code === 10 || (code >= 200 && code < 300) ? "instagram_permission" : [4, 17, 32, 613].includes(code) || res.status === 429 ? "instagram_limit" : "instagram_failed");
  }
}
