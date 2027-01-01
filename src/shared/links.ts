/** Sites that are known by name. Anything else goes by its own address. */
const SITES: Record<string, string> = {
  "github.com": "GitHub", "gitlab.com": "GitLab", "linkedin.com": "LinkedIn", "medium.com": "Medium", "x.com": "X", "twitter.com": "X", "instagram.com": "Instagram",
  "youtube.com": "YouTube", "bsky.app": "Bluesky", "stackoverflow.com": "Stack Overflow", "dev.to": "DEV", "substack.com": "Substack", "huggingface.co": "Hugging Face",
};

/** Added when an address is shared, and says nothing about where it leads. */
const TRACKING = /^(utm_.*|trk|trackingId|source|ref|referrer|fbclid|gclid|igshid|igsh|originalSubdomain)$/i;

export type Link = { url: string; site: string };

/** Reads an address as people type it. Only https on a public name, so it is safe to put in front of visitors. */
export function readLink(text: string): Link | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed) || typed.length > 300) return null;
  let url: URL;
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed.replace(/^http:/i, "https:") : `https://${typed}`); } catch { return null; }
  const host = url.hostname.replace(/^www\./, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/^[\w-]+(\.[\w-]+)*\.[a-z][a-z\d-]+$/i.test(host)) return null;
  const known = Object.keys(SITES).find((s) => host === s || host.endsWith(`.${s}`));
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  // The front page of a network says nothing about anybody.
  if (known && host === known && url.pathname === "/") return null;
  return { url: url.origin + url.pathname.replace(/\/+$/, "") + url.search, site: known ? SITES[known]! : host };
}

/** What to call each link. Two accounts at one site also get their own names, so nobody has to guess which is which. */
export function linkNames<T extends Link>(links: T[]): (T & { name: string })[] {
  return links.map((l) => {
    if (links.filter((x) => x.site === l.site).length < 2) return { ...l, name: l.site };
    const own = (l.site === "Medium" ? mediumAccount(l.url) : null) ?? new URL(l.url).pathname.split("/").filter(Boolean).at(-1);
    return { ...l, name: own ? `${l.site} (${own.replace(/^@/, "")})` : l.site };
  });
}

/** The account behind an Instagram profile. A post or a reel is not one. */
export function instagramAccount(address: string): string | null {
  const link = readLink(address);
  if (link?.site !== "Instagram") return null;
  const name = /^\/([\w.]{1,30})$/.exec(new URL(link.url).pathname)?.[1]?.toLowerCase();
  return name && !["p", "reel", "reels", "stories", "explore", "accounts", "direct"].includes(name) ? name : null;
}

/** The account behind a Medium profile, as its feed is named. Publications are not one person's. */
export function mediumAccount(address: string): string | null {
  const link = readLink(address);
  if (link?.site !== "Medium") return null;
  const { hostname, pathname } = new URL(link.url);
  const own = /^([\w-]{1,60})\.medium\.com$/.exec(hostname)?.[1];
  const name = own && own !== "www" ? own : /^\/@([\w.-]{1,60})(\/|$)/.exec(pathname)?.[1];
  return name?.toLowerCase() ?? null;
}
