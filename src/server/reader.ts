import { analyze, type DayRow, type PostRow } from "./analysis.js";
import type { Statement } from "../shared/schema.js";
import { visibleLinks } from "./links.js";
import type { Store } from "./store.js";

/** 1 everyone, 2 signed in, 3 invited, 9 the owner. The same numbers as visibility_rank() in the database. */
export type Viewer = 1 | 2 | 3 | 9;

type Row = Statement & { subjectId: string; objectId: string | null; subjectIsOwner: boolean; subjectType: string; objectType: string | null };

/** The only way the graph leaves this instance. Every query is limited to what this viewer may see. */
export const POST_ORDERS = ["newest", "views", "likes", "comments"] as const;
type PostOrder = (typeof POST_ORDERS)[number];
/** Told to the owner's AI tool, so it can tell them what to do instead of guessing. */
const NO_NUMBERS = "The account's token may not read views, reach, saves, shares, watch time and audience. They are missing, or old if an earlier token could read them. This is not a privacy setting. The user has to make a new token that includes the insights permission (instagram_manage_insights, or instagram_business_manage_insights for a token of the Instagram account itself) and connect the account again in the dashboard, under the account's settings.";

export class Reader {
  constructor(private store: Store, private viewer: Viewer) {}

  /** Whether somebody who signs in would see more. Says nothing about what. */
  async hasMore() {
    if (this.viewer > 1) return false;
    const { contact, contactVisibility } = await this.store.get("sharing");
    if (contact && contactVisibility === "known") return true;
    // Either a fact, or a repository behind a fact that everybody sees already.
    return (await this.store.db.query(
      `SELECT 1 FROM fact_access WHERE rank = 2 UNION ALL SELECT 1 FROM links WHERE visibility = 'known'
       UNION ALL SELECT 1 FROM account_access WHERE posts_rank = 2 OR stats_rank = 2
       UNION ALL SELECT 1 FROM evidence e JOIN fact_access f ON f.id = e.fact_id AND f.rank = 1 JOIN sources s ON s.id = e.source_id AND s.kind = 'repo' JOIN repo_access a ON a.id = s.repo_id AND a.rank = 2 LIMIT 1`)).length > 0;
  }

  async profile() {
    const owner = await this.owner();
    const { contact, contactVisibility } = await this.store.get("sharing");
    const rank = { public: 1, known: 2, invited: 3, hidden: 9 }[contactVisibility];
    const facts = owner ? (await this.facts()).filter((f) => f.subjectIsOwner) : [];
    return {
      name: owner?.name ?? null,
      ...(!owner && { note: "This person has not published a profile yet." }),
      about: facts.filter((f) => !f.objectId).map(clean),
      skills: facts.filter((f) => f.relation === "knows" || f.relation === "speaks").map(clean),
      personal: facts.filter((f) => ["interested_in", "supports", "runs"].includes(f.relation)).map(clean),
      contact: contact && rank <= this.viewer ? contact : null,
      links: await visibleLinks(this.store, this.viewer),
    };
  }

  /** Where to find the owner online. Numbers and posts of a connected account have a visibility of their own. */
  async accounts() {
    const rows = await this.store.db.query(
      `SELECT l.id::text, l.site, l.url, l.visibility, l.posts_visibility, l.stats_visibility, a.profile, a.read_at, x.posts_rank <= $1 AS posts, x.stats_rank <= $1 AS stats
       FROM links l LEFT JOIN accounts a ON a.link_id = l.id LEFT JOIN account_access x ON x.id = l.id WHERE visibility_rank(l.visibility) <= $1 ORDER BY l.id`, [this.viewer]);
    return rows.map((r) => ({
      id: r.id as string, site: r.site as string, address: r.url as string,
      // Only the owner learns that there is more, and who else may see it.
      ...(this.viewer === 9 && { connected: !!r.profile, visibleTo: { account: r.visibility, ...(r.profile && { posts: r.posts_visibility, numbers: r.stats_visibility }) } }),
      ...(r.posts && { postsInListPosts: true }),
      ...(r.stats && { numbers: { followers: r.profile.followers ?? null, posts: r.profile.posts ?? null, viewsLast30Days: r.profile.monthViews ?? null, reachLast30Days: r.profile.monthReach ?? null }, asOf: r.read_at && new Date(r.read_at).toISOString() }),
    }));
  }

  /** What was shared on connected accounts. Sorting by views says something about views, so it works only where those may be seen. */
  async posts({ account = null, sort = "newest", limit = 20, skip = 0 }: { account?: string | null; sort?: PostOrder; limit?: number; skip?: number } = {}) {
    const rows = await this.store.db.query(
      `SELECT l.id::text AS account, l.site, p.url, p.kind, p.caption, p.at, CASE WHEN x.stats_rank <= $1 THEN p.stats END AS stats
       FROM posts p JOIN links l ON l.id = p.link_id JOIN account_access x ON x.id = l.id
       WHERE x.posts_rank <= $1 AND ($2::bigint IS NULL OR l.id = $2::bigint)
       ORDER BY CASE WHEN x.stats_rank <= $1 THEN (p.stats->>$3::text)::bigint END DESC NULLS LAST, p.at DESC, p.post_id LIMIT $4 OFFSET $5`, [this.viewer, account, sort === "newest" ? null : sort, limit, skip]);
    return rows.map((r) => ({ account: r.account as string, site: r.site as string, address: r.url as string, kind: r.kind as string, text: r.caption as string, shared: new Date(r.at).toISOString(), ...(r.stats && { numbers: r.stats as Record<string, number> }) }));
  }

  /** How the owner's account does. For the owner alone, whatever is shared. */
  async analysis(account: string | null, span: number, zone: string) {
    if (this.viewer !== 9) return null;
    const db = this.store.db;
    const accounts = await db.query("SELECT l.id::text, l.site, l.url, a.audience, a.read_at, a.insights FROM accounts a JOIN links l ON l.id = a.link_id WHERE $1::bigint IS NULL OR l.id = $1::bigint ORDER BY l.id", [account]);
    return Promise.all(accounts.map(async (a) => {
      const posts = await db.query(
        `SELECT p.url, p.kind, p.caption, p.at, p.stats, p.detail, (SELECT (d.stats->>'views')::float8 FROM post_days d WHERE d.link_id = p.link_id AND d.post_id = p.post_id AND d.day BETWEEN current_date - 10 AND current_date - 6 ORDER BY d.day DESC LIMIT 1) AS before
         FROM posts p WHERE p.link_id = $1 ORDER BY p.at DESC`, [a.id]) as PostRow[];
      const days = await db.query("SELECT day::text, followers, numbers FROM account_days WHERE link_id = $1 AND day >= current_date - $2::int ORDER BY account_days.day", [a.id, span * 2 + 1]) as DayRow[];
      return { account: a.id as string, site: a.site as string, address: a.url as string, asOf: a.read_at && new Date(a.read_at).toISOString(), mayReadNumbers: a.insights as boolean, ...(!a.insights && { missing: NO_NUMBERS }), ...analyze({ posts, days, audience: a.audience, now: new Date(), span, zone }) };
    }));
  }

  /** What people wrote under the owner's posts. Other people's words, so for the owner alone. */
  async comments(account: string | null, limit: number) {
    if (this.viewer !== 9) return null;
    const rows = await this.store.db.query(
      `SELECT c.text, c.likes, c.at, p.url, p.caption FROM comments c JOIN posts p ON p.link_id = c.link_id AND p.post_id = c.post_id
       WHERE $1::bigint IS NULL OR c.link_id = $1::bigint ORDER BY c.at DESC NULLS LAST LIMIT $2`, [account, limit]);
    return rows.map((r) => ({ text: r.text as string, likes: r.likes as number | null, written: r.at && new Date(r.at).toISOString(), post: r.url as string, postText: (r.caption as string).slice(0, 120) }));
  }

  async experience() {
    return (await this.facts())
      .filter((f) => f.subjectIsOwner && ["works_at", "volunteered_at", "studied_at", "member_of", "holds", "received", "spoke_at", "took_part_in", "organized", "wrote"].includes(f.relation))
      .sort((a, b) => (b.from ?? "").localeCompare(a.from ?? "")).map(clean);
  }

  /** What the owner wrote, newest first. */
  async publications() {
    const [entities, facts] = [await this.entities("publication"), await this.facts()];
    // Somebody else's work that is only mentioned is not theirs.
    return entities.filter((e) => facts.some((f) => f.subjectIsOwner && f.objectId === e.id)).map(({ id, name }) => {
      const own = facts.filter((f) => f.subjectId === id), wrote = facts.find((f) => f.subjectIsOwner && f.objectId === id && f.relation === "wrote");
      const pick = (relation: string) => short(own.find((f) => f.relation === relation));
      return { title: name, published: wrote?.from ?? null, author: short(wrote, "wrote it"), description: pick("description"), link: pick("link"), covers: own.filter((f) => f.relation === "covers").map((f) => short(f)) };
    }).sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""));
  }

  async projects() {
    const [entities, facts] = [await this.entities("project"), await this.facts()];
    return entities.map(({ id, name }) => {
      const own = facts.filter((f) => f.subjectId === id);
      const pick = (relation: string) => short(own.find((f) => f.relation === relation));
      return {
        id, name, description: pick("description"), link: pick("link"), uses: own.filter((f) => f.relation === "uses").map((f) => short(f)),
        role: facts.filter((f) => f.subjectIsOwner && f.objectId === id).map((f) => short(f, f.relation)),
      };
      // A name that only comes up elsewhere, such as what inspired a project, is somebody else's.
    }).filter((p) => p.role.length || p.description || p.link || p.uses.length);
  }

  async project(id: string) {
    const entity = (await this.entities("project")).find((e) => e.id === id);
    if (!entity) return null;
    return { id, name: entity.name, facts: (await this.facts()).filter((f) => f.subjectId === id || f.objectId === id).map(clean) };
  }

  /** The given facts, as far as this viewer may still see them. */
  async byIds(ids: string[]) {
    return (await this.facts()).filter((f) => ids.includes(f.id)).map((f) => ({ ...clean(f), subjectType: f.subjectType, ...(f.objectType && { objectType: f.objectType }) }));
  }

  async search(query: string, limit: number) {
    const words = tokens(query);
    return (await this.facts())
      .map((f) => { const has = finder(f); return { f, score: words.filter(has).length }; })
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => clean(x.f));
  }

  /** Facts for several terms at once. Each term gets its turn, so a long text that mentions many does not push out the one that is exactly it. */
  async searchEach(terms: string[], limit: number) {
    const facts = await this.facts();
    const lists = terms.map((term) => {
      const words = tokens(term), whole = words.join(" ");
      return facts.map((f) => {
        const has = finder(f), named = [f.subject, f.object].some((n) => n && tokens(n).join(" ") === whole);
        return { f, score: !words.length || !words.every(has) ? 0 : named ? 2 : 1 };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.f);
    });
    const found = new Map<string, Row>();
    for (let turn = 0; found.size < limit && lists.some((l) => l.length > turn); turn++) for (const l of lists) if (l[turn] && found.size < limit) found.set(l[turn]!.id, l[turn]!);
    return [...found.values()].map(clean);
  }

  private async owner() {
    const [row] = await this.store.db.query("SELECT e.name FROM entities e JOIN entity_access a ON a.id = e.id AND a.rank <= $1 WHERE e.is_owner", [this.viewer]);
    return row as { name: string } | undefined;
  }
  /** Only entries that a visible fact mentions: a name must not outlive the source it came from. */
  private entities(type: string) {
    return this.store.db.query<{ id: string; name: string }>(
      `SELECT e.id::text, e.name FROM entities e JOIN entity_access a ON a.id = e.id AND a.rank <= $1 WHERE e.type = $2 AND e.status = 'approved'
         AND EXISTS (SELECT 1 FROM facts f JOIN fact_access fa ON fa.id = f.id AND fa.rank <= $1 WHERE e.id IN (f.subject_id, f.object_id)) ORDER BY lower(e.name)`, [this.viewer, type]);
  }
  private async facts(): Promise<Row[]> {
    const db = this.store.db;
    const [facts, evidence] = await Promise.all([
      db.query(
        `SELECT f.id::text, f.subject_id::text, f.object_id::text, s.name AS subject, s.is_owner, s.type AS subject_type, o.name AS object, o.type AS object_type,
           f.relation, f.value, f.started, f.ended
         FROM facts f JOIN fact_access a ON a.id = f.id AND a.rank <= $1 JOIN entities s ON s.id = f.subject_id LEFT JOIN entities o ON o.id = f.object_id
         WHERE f.status = 'approved' ORDER BY f.id`, [this.viewer]),
      db.query(
        // An article is named only to those who may know that the owner wrote it.
        `SELECT e.fact_id::text, e.quote, s.title, s.url, s.kind, CASE WHEN s.kind = 'repo' THEN coalesce(a.rank, 9) <= $1
           ELSE EXISTS (SELECT 1 FROM evidence w JOIN facts f ON f.id = w.fact_id AND f.relation = 'wrote' JOIN fact_access x ON x.id = f.id AND x.rank <= $1 WHERE w.source_id = s.id) END AS open
         FROM evidence e JOIN sources s ON s.id = e.source_id AND s.kind IN ('repo', 'article') LEFT JOIN repo_access a ON a.id = s.repo_id`, [this.viewer]),
    ]);
    const byFact = Map.groupBy(evidence, (e) => e.fact_id as string);
    return facts.map((f) => {
      const all = byFact.get(f.id) ?? [], open = all.filter((e) => e.open);
      // An article proves that it was written and what it covers. What its author says about themselves stays their word.
      const proof = open.filter((e) => e.kind === "repo" || !f.is_owner || f.relation === "wrote");
      const shown = (list: typeof all) => list.map(({ title, url, quote }) => ({ title, url, quote }));
      return {
        id: `f${f.id}`, subjectId: f.subject_id, objectId: f.object_id, subjectIsOwner: f.is_owner, subjectType: f.subject_type, objectType: f.object_type,
        subject: f.subject, relation: f.relation, object: f.object ?? undefined, detail: f.value ?? undefined,
        from: f.started ?? undefined, to: f.ended ?? undefined,
        // What a CV says about its own author is a claim, not proof.
        evidence: proof.length ? { basis: "linked", sources: shown(proof) } : all.some((e) => e.kind === "repo") ? { basis: "private_source" }
          : { basis: "self_declared", ...(open.length && { sources: shown(open) }) },
      } as Row;
    });
  }
}

const clean = ({ id, subject, relation, object, detail, from, to, evidence }: Row): Statement => ({ id, subject, relation, object, detail, from, to, evidence });
const short = (f: Row | undefined, text = f?.object ?? f?.detail) => f && { id: f.id, text, basis: f.evidence.basis };
/** Ignores case and accents, so "cirak" finds "Çırak". */
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i");
const tokens = (s: string) => fold(s).split(/[^\p{L}\p{N}+#.]+/u).map((w) => w.replace(/\.+$/, "")).filter(Boolean);
/** Whether a word is in a fact. A short one has to stand alone: "go" is not in "algorithm". */
function finder(f: Row) {
  const text = fold([f.subject, f.relation.replaceAll("_", " "), f.object, f.detail].filter(Boolean).join(" ")), all = new Set(tokens(text));
  return (word: string) => (word.length < 4 ? all.has(word) : text.includes(word));
}
