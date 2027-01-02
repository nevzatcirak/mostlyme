import { Problem } from "./problem.js";

export type Article = { title: string; url: string; published: string | null; text: string };

const MAX_FEED = 5 * 1024 * 1024;

/**
 * The latest articles of a Medium account. The address is built here from the account name alone, and a redirect
 * is not followed, so this never fetches anything but medium.com.
 */
export async function mediumArticles(http: typeof fetch, account: string): Promise<Article[]> {
  let xml: string;
  try {
    const res = await http(`https://medium.com/feed/@${encodeURIComponent(account)}`, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { accept: "application/rss+xml", "user-agent": "MostlyMe" } });
    if (res.status === 404) throw new Problem(404, "medium_not_found");
    if (!res.ok) throw new Problem(502, "medium_failed");
    xml = await limited(res);
  } catch (e) {
    throw e instanceof Problem ? e : new Problem(502, "medium_failed");
  }
  if (!xml.includes("<rss")) throw new Problem(502, "medium_failed");
  const articles = parseFeed(xml);
  if (!articles.length) throw new Problem(404, "medium_empty");
  return articles;
}

async function limited(res: Response) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    if ((size += part.length) > MAX_FEED) throw new Problem(502, "medium_failed");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export function parseFeed(xml: string): Article[] {
  // Texts in CDATA may contain anything, tags included, so they are taken out before the tags are read.
  const texts: string[] = [];
  let plain = "";
  for (let at = 0; ;) {
    const from = xml.indexOf("<![CDATA[", at), to = from < 0 ? -1 : xml.indexOf("]]>", from);
    if (to < 0) { plain += xml.slice(at); break; }
    plain += `${xml.slice(at, from)}\0${texts.push(xml.slice(from + 9, to)) - 1}\0`;
    at = to + 3;
  }
  const field = (item: string, tag: string) => {
    const from = item.indexOf(`<${tag}>`), to = item.indexOf(`</${tag}>`, from);
    return from < 0 || to < 0 ? "" : item.slice(from + tag.length + 2, to).split("\0").map((p, i) => (i % 2 ? texts[Number(p)] ?? "" : decode(p))).join("").trim();
  };
  return plain.split("<item>").slice(1).flatMap((rest) => {
    const item = rest.split("</item>")[0]!;
    const title = toText(field(item, "title")).replace(/\s+/g, " ").slice(0, 200), url = address(field(item, "link"));
    const date = new Date(field(item, "pubDate"));
    return title && url ? [{ title, url, published: Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 7), text: toText(field(item, "content:encoded")) }] : [];
  });
}

/** Without what Medium adds to follow the reader. */
function address(raw: string) {
  try { const url = new URL(raw); url.search = ""; url.hash = ""; return url.protocol === "https:" ? url.href : null; } catch { return null; }
}

export function toText(html: string) {
  return decode(html
    .replace(/<(script|style)\b[^>]*>[^]*?<\/\1>/gi, "")
    .replace(/<(?:br|\/p|\/h\d|\/li|\/pre|\/blockquote|\/figure|hr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, ""))
    .replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,6}));/gi, (all, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});
