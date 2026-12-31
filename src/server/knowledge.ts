import type { FactStatus, Knowledge as Overview, KnowledgeEntity, KnowledgeFact, KnowledgeSource, OntologyProposal, ProfileLink, Visibility } from "../shared/schema.js";
import { mediumArticles, type Article } from "./articles.js";
import { sha256 } from "./crypto.js";
import type { Queryable } from "./db.js";
import { extract, isPrivate, type Found } from "./extract.js";
import type { GitHub } from "./github.js";
import type { Llm } from "./llm.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const RANKS: Record<number, Visibility> = { 1: "public", 2: "known", 3: "invited" };
const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Fills the graph and takes the owner's decisions. Nothing here is served to visitors; see reader.ts. */
export class Knowledge {
  private queue: Promise<void> = Promise.resolve();
  constructor(private store: Store, private github: GitHub, private llm: Llm, private http: typeof fetch) {}
  private get db() { return this.store.db; }

  /** An import cannot survive a restart, so say so instead of showing it as running forever. */
  async recover() {
    await this.db.query("UPDATE sources SET status = 'failed', error = 'interrupted' WHERE status = 'reading'");
  }
  idle = () => this.queue;

  // --- Imports. They run one at a time, after the request has been answered ---

  async addDocument(title: string, text: string, actor: string) {
    if (!text.trim()) throw new Problem(400, "document_empty");
    if (!(await this.store.get("models")).main) throw new Problem(409, "model_missing");
    const [row] = await this.db.query("INSERT INTO sources (kind, title) VALUES ('document', $1) RETURNING id::text", [title]);
    await this.store.audit(actor, "knowledge.imported", { title });
    this.run(row!.id, async () => {
      const result = await extract(this.llm, text, { ...(await this.context()), kind: "document" });
      await this.save(row!.id, result.found, result.dropped);
    });
  }

  async addRepos(actor: string) {
    const repos = await this.db.query(
      `SELECT r.id::text, r.full_name, r.url FROM repos r JOIN installations i ON i.id = r.installation_id AND i.trusted
       WHERE r.visibility <> 'hidden' ORDER BY r.full_name`);
    if (!repos.length) throw new Problem(409, "repos_all_hidden");
    for (const repo of repos) {
      const [row] = await this.db.query(
        `INSERT INTO sources (kind, title, url, repo_id) VALUES ('repo', $1, $2, $3)
         ON CONFLICT (repo_id) DO UPDATE SET title = excluded.title, url = excluded.url, status = 'reading', error = NULL
         RETURNING id::text`, [repo.full_name, repo.url, repo.id]);
      this.run(row!.id, () => this.readRepo(row!.id, repo.id));
    }
    await this.store.audit(actor, "knowledge.repos_imported", { count: repos.length });
  }

  /** Reads the latest articles of a Medium account. Ones that did not change since last time are left alone. */
  async addArticles(account: string, actor: string, first: () => Promise<void> = async () => {}) {
    const articles = (await mediumArticles(this.http, account)).filter((a) => !isPrivate(a.title));
    await first();
    let reading = 0;
    for (const article of articles) {
      const digest = sha256(JSON.stringify(article));
      const [row] = await this.db.query(
        `INSERT INTO sources (kind, title, url) VALUES ('article', $1, $2)
         ON CONFLICT (url) WHERE kind = 'article' DO UPDATE SET title = excluded.title, status = 'reading', error = NULL
           WHERE sources.status <> 'reading' AND NOT (sources.status = 'ready' AND sources.digest IS NOT DISTINCT FROM $3)
         RETURNING id::text`, [article.title, article.url, digest]);
      if (!row) continue;
      reading++;
      this.run(row.id, () => this.readArticle(row.id, article, digest));
    }
    if (reading) await this.store.audit(actor, "knowledge.articles_imported", { count: reading });
    return reading;
  }

  private async readArticle(sourceId: string, { title, url, published, text }: Article, digest: string) {
    const article = { ref: "article" } as const;
    const plain = { value: null, object: null, started: null, ended: null, confidence: 1 };
    // Medium states these itself, so no model is involved.
    const found: Found[] = [
      { ...plain, subject: { ref: "owner" }, relation: "wrote", object: article, started: published, ended: published, quote: title },
      { ...plain, subject: article, relation: "link", value: url, quote: url },
    ];
    let dropped = 0;
    const model = !!text && !!(await this.store.get("models")).main;
    if (model) {
      const result = await extract(this.llm, `${title}\n${text}`.slice(0, 20_000), { ...(await this.context()), kind: "article" });
      found.push(...result.found);
      dropped = result.dropped;
    }
    await this.save(sourceId, found, dropped, { type: "publication", key: `article:${url}`, name: title });
    // Without a model the text is still unread, so it stays due.
    if (model) await this.db.query("UPDATE sources SET digest = $2 WHERE id = $1", [sourceId, digest]);
  }

  private async readRepo(sourceId: string, repoId: string) {
    const repo = await this.github.read(repoId);
    const lines: string[] = [];
    const found: Found[] = [];
    const add = (quote: string, fact: Partial<Found> & Pick<Found, "relation">) => {
      if (!lines.includes(quote)) lines.push(quote);
      found.push({ subject: { ref: "project" }, object: null, value: null, started: null, ended: null, confidence: 1, quote, ...fact });
    };
    // GitHub states these itself, so no model is involved.
    if (!repo.fork) add(`Repository: ${repo.name}`, { subject: { ref: "owner" }, relation: repo.mine ? "built" : "contributed_to", object: { ref: "project" }, confidence: repo.mine ? 1 : 0.5 });
    add(`Address: ${repo.url}`, { relation: "link", value: repo.url });
    let dropped = 0;
    if (repo.description && isPrivate(repo.description)) dropped++;
    else if (repo.description) add(`Description: ${repo.description}`, { relation: "description", value: repo.description.slice(0, 600) });
    for (const name of repo.languages.slice(0, 5)) add(`Languages: ${repo.languages.join(", ")}`, { relation: "uses", object: { type: "skill", name } });

    if (repo.readme.trim() && (await this.store.get("models")).main) {
      const text = `${repo.topics.length ? `Topics: ${repo.topics.join(", ")}\n` : ""}${repo.readme.slice(0, 60_000)}`;
      const result = await extract(this.llm, text, { ...(await this.context()), kind: "repository" });
      found.push(...result.found);
      dropped += result.dropped;
    }
    await this.save(sourceId, found, dropped, { type: "project", key: `repo:${repoId}`, name: repo.name, repoId });
  }

  private async context() {
    const rows = await this.db.query("SELECT kind, name FROM ontology WHERE status IN ('core', 'approved') ORDER BY name");
    const names = await this.db.query("SELECT name FROM entities WHERE status <> 'rejected' AND NOT is_owner ORDER BY id LIMIT 200");
    const of = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => r.name as string);
    return { types: of("entity"), relations: of("relation"), names: names.map((r) => r.name as string) };
  }

  private run(sourceId: string, work: () => Promise<void>) {
    this.queue = this.queue.then(work).catch(async (e) => {
      if (!(e instanceof Problem)) console.error(e);
      await this.db.query("UPDATE sources SET status = 'failed', error = $2 WHERE id = $1", [sourceId, e instanceof Problem ? e.code : "internal"]);
    }).catch((e) => console.error(e));
  }

  /** Everything new starts as a proposal that nobody but the owner sees. Earlier decisions are kept. */
  private async save(sourceId: string, found: Found[], dropped: number, self?: { type: string; key: string; name: string; repoId?: string }) {
    await this.db.tx(async (q) => {
      const [source] = await q.query("SELECT 1 FROM sources WHERE id = $1 FOR UPDATE", [sourceId]);
      if (!source) return; // Deleted while it was being read.
      const entity = async (e: Exclude<Found["object"], null>) => {
        if ("ref" in e && e.ref === "owner") return this.ownerId(q);
        const own = "ref" in e ? self! : null, { type, name } = own ?? (e as { type: string; name: string });
        await this.propose(q, "entity", type);
        // A repository or article keeps its own entry, so two with one name stay apart.
        // A name mentioned elsewhere means that one when exactly one carries it.
        if (own) {
          await q.query(
            `UPDATE entities SET key = $1, repo_id = $2 WHERE type = $4 AND key = $3 AND status = 'proposed'
             AND NOT EXISTS (SELECT 1 FROM entities WHERE type = $4 AND key = $1)`, [own.key, own.repoId ?? null, nameKey(name), type]);
        } else if (type === "project" || type === "publication") {
          const same = await q.query("SELECT id::text FROM entities WHERE type = $1 AND key LIKE $2 AND lower(name) = $3", [type, type === "project" ? "repo:%" : "article:%", nameKey(name)]);
          if (same.length === 1) return same[0]!.id as string;
        }
        const [row] = await q.query(
          `INSERT INTO entities (type, key, name, repo_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (type, key) DO UPDATE SET type = excluded.type RETURNING id::text`,
          [type, own?.key ?? nameKey(name), name, own?.repoId ?? null]);
        return row!.id as string;
      };
      const kept: string[] = [];
      for (const f of found) {
        if (f.relation === "full_name") {
          // Only a first suggestion. Once the owner has decided, the name is theirs.
          await q.query("UPDATE entities SET name = $2 WHERE id = $1 AND status = 'proposed'", [await this.ownerId(q), f.value]);
          continue;
        }
        const subject = await entity(f.subject);
        const object = f.object ? await entity(f.object) : null;
        if (subject === object) { dropped++; continue; }
        await this.propose(q, "relation", f.relation);
        const key = JSON.stringify([subject, f.relation, object, f.value ? nameKey(f.value) : null, f.started, f.ended]);
        const [row] = await q.query(
          `INSERT INTO facts (key, subject_id, relation, object_id, value, started, ended, confidence) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (key) DO UPDATE SET confidence = greatest(facts.confidence, excluded.confidence) RETURNING id::text`,
          [key, subject, f.relation, object, f.value, f.started, f.ended, f.confidence]);
        await q.query(
          "INSERT INTO evidence (fact_id, source_id, quote) VALUES ($1, $2, $3) ON CONFLICT (fact_id, source_id) DO UPDATE SET quote = excluded.quote",
          [row!.id, sourceId, f.quote]);
        kept.push(row!.id);
      }
      await q.query("DELETE FROM evidence WHERE source_id = $1 AND NOT (fact_id = ANY($2::bigint[])) AND fact_id IN (SELECT id FROM facts WHERE status = 'proposed')", [sourceId, kept]);
      await this.prune(q);
      await q.query("UPDATE sources SET status = 'ready', error = NULL, found = $2, dropped = $3 WHERE id = $1", [sourceId, new Set(kept).size, dropped]);
    });
  }

  private async ownerId(q: Queryable) {
    const [known] = await q.query("SELECT id::text FROM entities WHERE is_owner");
    if (known) return known.id as string;
    const [who] = await q.query("SELECT owner_label FROM instance");
    const [row] = await q.query("INSERT INTO entities (type, key, name, is_owner) VALUES ('person', 'owner', $1, true) RETURNING id::text", [!who?.owner_label || isPrivate(who.owner_label) ? "Owner" : who.owner_label]);
    return row!.id as string;
  }
  private async propose(q: Queryable, kind: "entity" | "relation", name: string) {
    await q.query("INSERT INTO ontology (kind, name, status) VALUES ($1, $2, 'proposed') ON CONFLICT DO NOTHING", [kind, name]);
  }
  /** Drops facts without a source, then entries and proposals nothing refers to. */
  private async prune(q: Queryable) {
    await q.query("DELETE FROM facts f WHERE NOT EXISTS (SELECT 1 FROM evidence e WHERE e.fact_id = f.id)");
    await q.query("DELETE FROM entities e WHERE NOT is_owner AND NOT EXISTS (SELECT 1 FROM facts f WHERE f.subject_id = e.id OR f.object_id = e.id)");
    await q.query(
      `DELETE FROM ontology o WHERE status = 'proposed' AND NOT EXISTS (SELECT 1 FROM entities e WHERE o.kind = 'entity' AND e.type = o.name)
       AND NOT EXISTS (SELECT 1 FROM facts f WHERE o.kind = 'relation' AND f.relation = o.name)`);
  }

  async removeSource(id: string, actor: string) {
    await this.db.tx(async (q) => {
      const [row] = await q.query("DELETE FROM sources WHERE id = $1 RETURNING title", [id]);
      if (!row) throw new Problem(404, "not_found");
      await this.prune(q);
      await this.store.audit(actor, "knowledge.source_removed", { title: row.title }, q);
    });
  }

  // --- The owner's decisions ---

  async review(ids: string[], decision: { approve: Visibility } | "reject", actor: string) {
    await this.db.tx(async (q) => {
      const facts = await q.query("SELECT id::text, subject_id::text, object_id::text FROM facts WHERE id = ANY($1::bigint[]) FOR UPDATE", [ids]);
      if (facts.length !== new Set(ids).size) throw new Problem(404, "not_found");
      if (decision === "reject") {
        await q.query("UPDATE facts SET status = 'rejected', visibility = 'hidden' WHERE id = ANY($1::bigint[])", [ids]);
      } else {
        const ends = [...new Set(facts.flatMap((f) => [f.subject_id, f.object_id]).filter(Boolean))];
        const open = await q.query(
          `SELECT 1 FROM ontology WHERE status IN ('proposed', 'rejected') AND ((kind = 'relation' AND name IN (SELECT relation FROM facts WHERE id = ANY($1::bigint[])))
           OR (kind = 'entity' AND name IN (SELECT type FROM entities WHERE id = ANY($2::bigint[])))) LIMIT 1`, [ids, ends]);
        if (open.length) throw new Problem(409, "type_undecided");
        await q.query("UPDATE facts SET status = 'approved', visibility = $2 WHERE id = ANY($1::bigint[])", [ids, decision.approve]);
        // Entries met for the first time follow this choice. Ones already decided are never widened.
        await q.query("UPDATE entities SET status = 'approved', visibility = $2 WHERE id = ANY($1::bigint[]) AND status <> 'approved'", [ends, decision.approve]);
      }
      await this.store.audit(actor, decision === "reject" ? "knowledge.rejected" : "knowledge.approved",
        { count: facts.length, ...(decision !== "reject" && { visibility: decision.approve }) }, q);
    });
  }

  async updateEntity(id: string, input: { name?: string; visibility?: Visibility }, actor: string) {
    await this.db.tx(async (q) => {
      const [row] = await q.query("SELECT name, status FROM entities WHERE id = $1 FOR UPDATE", [id]);
      if (!row) throw new Problem(404, "not_found");
      if (input.visibility && row.status !== "approved") throw new Problem(409, "entity_undecided");
      await q.query("UPDATE entities SET name = coalesce($2, name), visibility = coalesce($3, visibility) WHERE id = $1", [id, input.name ?? null, input.visibility ?? null]);
      await this.store.audit(actor, "knowledge.entity_updated", { name: input.name ?? row.name }, q);
    });
  }

  async decideType({ kind, name }: OntologyProposal, approved: boolean, actor: string) {
    await this.db.tx(async (q) => {
      const rows = await q.query("UPDATE ontology SET status = $3 WHERE kind = $1 AND name = $2 AND status = 'proposed' RETURNING 1", [kind, name, approved ? "approved" : "rejected"]);
      if (!rows.length) throw new Problem(404, "not_found");
      if (!approved) {
        await q.query(kind === "relation" ? "UPDATE facts SET status = 'rejected' WHERE relation = $1"
          : "UPDATE facts SET status = 'rejected' WHERE subject_id IN (SELECT id FROM entities WHERE type = $1) OR object_id IN (SELECT id FROM entities WHERE type = $1)", [name]);
      }
      await this.store.audit(actor, approved ? "knowledge.type_approved" : "knowledge.type_rejected", { name }, q);
    });
  }

  async overview(): Promise<Overview> {
    const [links, sources, proposals, entities, facts, evidence] = await Promise.all([
      this.db.query<ProfileLink>("SELECT id::text, url, site, visibility FROM links ORDER BY links.id"),
      this.db.query<KnowledgeSource>("SELECT id::text, kind, title, url, status, error, found, dropped FROM sources ORDER BY kind, title, id"),
      this.db.query<OntologyProposal>("SELECT kind, name FROM ontology WHERE status = 'proposed' ORDER BY kind, name"),
      this.db.query<KnowledgeEntity>("SELECT id::text, type, name, is_owner AS owner, status, visibility FROM entities ORDER BY is_owner DESC, type, lower(name)"),
      this.db.query(
        `SELECT f.id::text, f.subject_id::text AS "subjectId", s.name AS subject, f.relation, f.object_id::text AS "objectId", o.name AS object, f.value, f.started, f.ended, f.confidence, f.status, f.visibility, a.rank
         FROM facts f JOIN fact_access a ON a.id = f.id JOIN entities s ON s.id = f.subject_id LEFT JOIN entities o ON o.id = f.object_id
         ORDER BY s.is_owner DESC, lower(s.name), f.relation, f.started DESC NULLS LAST, f.id`),
      this.db.query("SELECT e.fact_id::text, s.title, s.url, e.quote FROM evidence e JOIN sources s ON s.id = e.source_id ORDER BY s.kind DESC, s.id"),
    ]);
    const quotes = Map.groupBy(evidence, (e) => e.fact_id as string);
    return {
      links, sources, proposals, entities,
      facts: facts.map(({ rank, ...f }) => ({
        ...f, status: f.status as FactStatus, effective: RANKS[rank] ?? "hidden",
        evidence: (quotes.get(f.id) ?? []).map(({ title, url, quote }) => ({ title, url, quote })),
      })) as KnowledgeFact[],
    };
  }
}
