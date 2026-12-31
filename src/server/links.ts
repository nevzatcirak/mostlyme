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

  async show(id: string, visibility: Visibility, actor: string) {
    const [row] = await this.store.db.query("UPDATE links SET visibility = $2 WHERE id = $1 RETURNING url", [id, visibility]);
    if (!row) throw new Problem(404, "not_found");
    await this.store.audit(actor, "link.saved", { link: row.url, visibility });
  }

  async remove(id: string, actor: string) {
    const [row] = await this.store.db.query("DELETE FROM links WHERE id = $1 RETURNING url", [id]);
    if (!row) throw new Problem(404, "not_found");
    await this.store.audit(actor, "link.removed", { link: row.url });
  }

  async address(id: string) {
    const [row] = await this.store.db.query("SELECT url FROM links WHERE id = $1", [id]);
    if (!row) throw new Problem(404, "not_found");
    return row.url as string;
  }
}

export const visibleLinks = (store: Store, viewer: number) =>
  store.db.query<Link>("SELECT site, url FROM links WHERE visibility_rank(visibility) <= $1 ORDER BY links.id", [viewer]);
