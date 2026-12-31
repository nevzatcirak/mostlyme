import type { Visibility } from "../shared/schema.js";
import { readLink, type Link } from "../shared/links.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const MAX = 20;

/** Where else to find the owner. They state these themselves, so they are no facts and need no evidence. */
export class Links {
  constructor(private store: Store) {}

  /** An address that is already there only changes who sees it. */
  async save(address: string, visibility: Visibility, actor: string, articles = false) {
    const link = readLink(address);
    if (!link) throw new Problem(400, "link_invalid");
    await this.store.db.tx(async (q) => {
      await q.query("LOCK TABLE links IN SHARE ROW EXCLUSIVE MODE");
      const others = await q.query("SELECT 1 FROM links WHERE url <> $1", [link.url]);
      if (others.length >= MAX) throw new Problem(409, "too_many_links");
      await q.query("INSERT INTO links (url, site, visibility, articles) VALUES ($1, $2, $3, $4) ON CONFLICT (url) DO UPDATE SET visibility = excluded.visibility, articles = links.articles OR excluded.articles", [link.url, link.site, visibility, articles]);
      await this.store.audit(actor, "link.saved", { link: link.url, visibility }, q);
    });
  }

  /** Who sees the link, and for a connected account what was shared there and its numbers. */
  async show(id: string, change: { visibility?: Visibility; posts?: Visibility; stats?: Visibility }, actor: string) {
    await this.store.db.tx(async (q) => {
      const [row] = await q.query("UPDATE links SET visibility = coalesce($2, visibility), posts_visibility = coalesce($3, posts_visibility), stats_visibility = coalesce($4, stats_visibility) WHERE id = $1 RETURNING url",
        [id, change.visibility ?? null, change.posts ?? null, change.stats ?? null]);
      if (!row) throw new Problem(404, "not_found");
      for (const [part, action] of [["visibility", "link.saved"], ["posts", "link.posts"], ["stats", "link.stats"]] as const) if (change[part]) await this.store.audit(actor, action, { link: row.url, visibility: change[part] }, q);
    });
  }

  async remove(id: string, actor: string) {
    await this.store.db.tx(async (q) => {
      const [row] = await q.query("DELETE FROM links WHERE id = $1 RETURNING url", [id]);
      if (!row) throw new Problem(404, "not_found");
      await this.store.setSecret(`instagram.${id}`, null, q);
      await q.query("DELETE FROM refreshes WHERE id = $1", [`link:${id}`]);
      await this.store.audit(actor, "link.removed", { link: row.url }, q);
    });
  }

  async address(id: string) {
    const [row] = await this.store.db.query("SELECT url FROM links WHERE id = $1", [id]);
    if (!row) throw new Problem(404, "not_found");
    return row.url as string;
  }
}

export const visibleLinks = (store: Store, viewer: number) =>
  store.db.query<Link>("SELECT site, url FROM links WHERE visibility_rank(visibility) <= $1 ORDER BY links.id", [viewer]);
