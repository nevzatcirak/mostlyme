import { REFRESH_HOURS, type Feed } from "../shared/schema.js";
import { mediumAccount } from "../shared/links.js";
import type { Instagram } from "./instagram.js";
import type { Knowledge } from "./knowledge.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

/**
 * Looks again at sources that live elsewhere: a Medium account, the shared repositories, a connected Instagram account.
 * What did not change costs no model call, and what is new waits for the owner like any other import.
 */
export class Refresh {
  private timer: NodeJS.Timeout | undefined;
  constructor(private store: Store, private knowledge: Knowledge, private instagram: Instagram) {}

  async list(): Promise<Feed[]> {
    const [links, repos, runs] = await Promise.all([
      this.store.db.query("SELECT id::text, url, a.link_id IS NOT NULL AS account FROM links LEFT JOIN accounts a ON a.link_id = links.id WHERE articles OR a.link_id IS NOT NULL ORDER BY links.id"),
      this.store.db.query("SELECT count(*)::int AS n FROM sources WHERE kind = 'repo'"),
      this.store.db.query("SELECT id, at, found, error FROM refreshes"),
    ]);
    const run = (id: string) => { const r = runs.find((x) => x.id === id); return { lastAt: r ? new Date(r.at).toISOString() : null, changed: r?.found ?? null, error: r?.error ?? null }; };
    return [
      ...links.map((l) => ({ id: `link:${l.id}`, kind: l.account ? "instagram" as const : "medium" as const, title: (l.url as string).replace(/^https:\/\/(www\.)?/, ""), ...run(`link:${l.id}`) })),
      ...(repos[0]?.n ? [{ id: "repos", kind: "github" as const, title: "GitHub", ...run("repos") }] : []),
    ];
  }

  /** Reads one feed again, or all of them. Says how many things changed; they are read after this returns. */
  async run(id: string | null, actor: string) {
    const feeds = (await this.list()).filter((f) => !id || f.id === id);
    if (id && !feeds.length) throw new Problem(404, "not_found");
    const result = [];
    for (const f of feeds) result.push(await this.read(f, actor));
    if (id && result[0]!.error) throw new Problem(502, result[0]!.error);
    return result;
  }

  private async read(feed: Feed, actor: string) {
    let changed = 0, error: string | null = null;
    try {
      if (feed.id === "repos") changed = await this.knowledge.addRepos(actor, true);
      else if (feed.kind === "instagram") changed = await this.instagram.read(feed.id.slice("link:".length));
      else changed = await this.knowledge.addArticles(mediumAccount(`https://${feed.title}`)!, actor);
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e);
      error = e instanceof Problem ? e.code : "internal";
    }
    await this.store.db.query("INSERT INTO refreshes (id, at, found, error) VALUES ($1, now(), $2, $3) ON CONFLICT (id) DO UPDATE SET at = now(), found = excluded.found, error = excluded.error", [feed.id, changed, error]);
    return { id: feed.id, title: feed.title, changed, error };
  }

  start(every = 10 * 60_000) { this.timer = setInterval(() => void this.tick().catch((e) => console.error(e)), every); this.timer.unref(); }
  stop() { clearInterval(this.timer); }

  /** Reads what is due. The row is claimed first, so two servers on one database do not both read it. */
  async tick() {
    await this.instagram.keep();
    const { every } = await this.store.get("refresh");
    for (const feed of await this.list()) {
      // A connected account is read every day: it needs no model, and a day that was not noted is gone.
      const hours = feed.kind === "instagram" ? 23 : every === "off" ? 0 : REFRESH_HOURS[every];
      if (!hours) continue;
      const [mine] = await this.store.db.query(
        "INSERT INTO refreshes (id, at) VALUES ($1, now()) ON CONFLICT (id) DO UPDATE SET at = now() WHERE refreshes.at < now() - make_interval(hours => $2::int) RETURNING id", [feed.id, hours]);
      if (mine) await this.read(feed, "schedule");
    }
  }
}
