import { lookup } from "node:dns/promises";
import { get as request } from "node:https";
import { BlockList, isIP } from "node:net";
import { decode } from "./articles.js";

const MAX_BYTES = 1_500_000;
const MAX_TEXT = 12_000;
const MIN_TEXT = 200;
const MAX_HOPS = 4;
const TIMEOUT_MS = 12_000;
/** Says plainly who is asking. Sites that do not want that are left alone. */
const AGENT = "MostlyMe/1 (+https://github.com/nevzatcirak/mostlyme)";

export type Fetched = { status: number; location?: string; type: string; body: string };
export type Get = (url: URL, signal: AbortSignal) => Promise<Fetched>;
/** `closed`: the site does not let assistants read this. `failed`: there was nothing to read. */
export type Page = { ok: true; title: string; text: string } | { ok: false; why: "closed" | "failed" };

// ---- Only the open internet ----

const inner = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) inner.addSubnet(net, bits);
// Forms of IPv6 that carry an IPv4 address, and the one for examples.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) inner.addSubnet(net, bits, "ipv6");
const world = new BlockList();
world.addSubnet("2000::", 3, "ipv6");

export const isPublic = (ip: string) => (isIP(ip) === 4 ? !inner.check(ip) : isIP(ip) === 6 ? world.check(ip, "ipv6") && !inner.check(ip, "ipv6") : false);

/** An ordinary public https address, or null. A bare number would skip the name check below, so it is refused here. */
export function pageUrl(raw: string): URL | null {
  let url: URL;
  try { url = new URL(raw.replace(/^http:/i, "https:")); } catch { return null; }
  url.hash = "";
  return url.protocol === "https:" && !url.port && !url.username && !url.password && !isIP(url.hostname.replace(/^\[|\]$/g, "")) && url.hostname.includes(".") ? url : null;
}

/** The name is looked up once and the connection goes to exactly that address, so it cannot change in between. */
export const openPage: Get = async (url, signal) => {
  const found = await lookup(url.hostname, { all: true });
  if (!found.length || !found.every((a) => isPublic(a.address))) throw new Error("not public");
  return new Promise((done, fail) => {
    const req = request(url, {
      signal, agent: false, headers: { "user-agent": AGENT, accept: "text/html, text/plain;q=0.8", "accept-encoding": "identity" },
      lookup: (_name, options, callback: any) => (options.all ? callback(null, found) : callback(null, found[0]!.address, found[0]!.family)),
    }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      const end = () => done({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers["content-type"] ?? "", body: Buffer.concat(parts).toString("utf8") });
      res.on("data", (part: Buffer) => { parts.push(part); size += part.length; if (size > MAX_BYTES) { end(); res.destroy(); } });
      res.on("end", end);
      res.on("error", fail);
    });
    req.on("error", fail);
  });
};

// ---- What a site allows ----

/** RFC 9309: the group for us or for everybody, and in it the longest rule that fits. Allow wins a tie. */
export function allowed(robots: string, path: string) {
  const groups: { names: string[]; rules: [allow: boolean, pattern: string][] }[] = [];
  let naming = false;
  for (const line of robots.slice(0, 500_000).split(/\r?\n|\r/).slice(0, 10_000)) {
    const clean = line.split("#", 1)[0]!, colon = clean.indexOf(":");
    if (colon < 0) continue;
    const key = clean.slice(0, colon).trim().toLowerCase(), value = clean.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!naming) groups.push({ names: [], rules: [] });
      groups.at(-1)!.names.push(value.toLowerCase());
      naming = true;
    } else if (key === "content-signal") {
      // The newer way to say that a page is not meant for an AI to read.
      naming = false;
      if (/\bai-input\s*=\s*no\b/i.test(value) && groups.length) groups.at(-1)!.rules.push([false, "/"]);
    } else if (key === "allow" || key === "disallow") {
      naming = false;
      if (value && groups.length) groups.at(-1)!.rules.push([key === "allow", value]);
    }
  }
  const ours = groups.filter((g) => g.names.includes("mostlyme"));
  let best = -1, may = true;
  for (const [allow, pattern] of (ours.length ? ours : groups.filter((g) => g.names.includes("*"))).flatMap((g) => g.rules)) {
    if (fits(pattern, path) && (pattern.length > best || (pattern.length === best && allow))) { best = pattern.length; may = allow; }
  }
  return may;
}
/** `*` stands for anything and `$` for the end. Goes through the path once, whatever the pattern. */
function fits(pattern: string, path: string) {
  const whole = pattern.endsWith("$"), parts = (whole ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  if (parts.length === 1) return !whole || at === path.length;
  for (const part of parts.slice(1, -1)) { const i = path.indexOf(part, at); if (i < 0) return false; at = i + part.length; }
  const last = parts.at(-1)!;
  return whole ? path.length - last.length >= at && path.endsWith(last) : path.indexOf(last, at) >= 0;
}

/** Reads one page that somebody gave the address of, if the site allows it. Never throws. */
export async function readPage(start: URL, get: Get, signal?: AbortSignal): Promise<Page> {
  const stop = signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
  let url: URL | null = start;
  try {
    const post = postAddress(start);
    if (post) return await readPost(post, get, stop);
    for (let hop = 0; url && hop < MAX_HOPS; hop++) {
      const robots = await get(new URL("/robots.txt", url), stop);
      // No such file means no wishes. A server in trouble cannot say, and then the answer is no.
      if (robots.status >= 500 || (robots.status === 200 && !allowed(robots.body, url.pathname + url.search))) return { ok: false, why: "closed" };
      const res: Fetched = await get(url, stop);
      if (res.status >= 300 && res.status < 400 && res.location) { url = pageUrl(new URL(res.location, url).href); continue; }
      if ([401, 403, 429, 451, 999].includes(res.status)) return { ok: false, why: "closed" };
      if (res.status !== 200 || !/^(text\/html|text\/plain|application\/xhtml)/i.test(res.type)) break;
      const page = /^text\/plain/i.test(res.type) ? { title: "", text: res.body.trim() } : readable(res.body);
      if (page.text.length < MIN_TEXT) break;
      return { ok: true, title: page.title.slice(0, 300), text: page.text.slice(0, MAX_TEXT) };
    }
  } catch { /* Whatever went wrong, there is nothing to read. */ }
  return { ok: false, why: "failed" };
}

/** X closes its pages to programs, but has an open service for quoting a public post elsewhere, which needs no account. */
function postAddress(url: URL) {
  const id = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(url.hostname) && /^\/(\w{1,20})\/status\/(\d{1,20})/.exec(url.pathname);
  return id ? `https://x.com/${id[1]}/status/${id[2]}` : null;
}
async function readPost(address: string, get: Get, stop: AbortSignal): Promise<Page> {
  const res = await get(new URL(`https://publish.x.com/oembed?${new URLSearchParams({ url: address, omit_script: "true", dnt: "true" })}`), stop);
  if (res.status === 403) return { ok: false, why: "closed" };
  const { html, author_name: author } = res.status === 200 ? JSON.parse(res.body) : {};
  const text = typeof html === "string" ? readable(html).text : "";
  return text ? { ok: true, title: `Post on X by ${typeof author === "string" ? author.slice(0, 100) : "somebody"}`, text: text.slice(0, MAX_TEXT) } : { ok: false, why: "failed" };
}

// ---- From a page to its words ----

const SKIP = new Set(["script", "style", "noscript", "svg", "template", "nav", "header", "footer", "iframe", "select", "button"]);
const BREAK = new Set(["p", "div", "br", "li", "ul", "ol", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "title", "dt", "dd"]);

/** Job pages mostly describe the job in a form for search engines too. That is cleaner than the page around it. Goes through the page once. */
export function readable(html: string): { title: string; text: string } {
  // Only A to Z, because a Turkish "İ" gets longer in lower case and would shift every position after it.
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase()), jobs: string[] = [];
  /** Names that are not closed any more, so the rest is searched once for each of them. */
  const unclosed = new Set<string>();
  let out = "", title = "", at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) { out += html.slice(at); break; }
    out += html.slice(at, open);
    if (html.startsWith("<!--", open)) { const end = html.indexOf("-->", open); if (end < 0) break; at = end + 3; continue; }
    const close = html.indexOf(">", open);
    if (close < 0) break;
    at = close + 1;
    const [, slash, name = ""] = /^<(\/?)([a-z][a-z0-9-]*)/.exec(lower.slice(open, open + 40)) ?? [];
    if (BREAK.has(name)) out += "\n";
    if (slash || html[close - 1] === "/" || !(SKIP.has(name) || name === "title")) continue;
    if (unclosed.has(name)) continue;
    const end = lower.indexOf(`</${name}`, at);
    if (end < 0) { if (name === "script" || name === "style") break; unclosed.add(name); continue; }
    if (name === "title") title ||= tidy(html.slice(at, end));
    else if (name === "script" && lower.slice(open, close).includes("ld+json")) jobs.push(html.slice(at, end));
    at = end;
  }
  for (const raw of jobs) { const job = posting(raw); if (job) return { title: job.title || title, text: job.text }; }
  return { title, text: tidy(out) };
}
const tidy = (s: string) => decode(s).replace(/[^\S\n]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();

function posting(raw: string) {
  let data: any;
  try { data = JSON.parse(raw); } catch { return null; }
  const all = [data].flat().flatMap((d: any) => [d, ...[d?.["@graph"] ?? []].flat()]);
  const job = all.find((d: any) => [d?.["@type"]].flat().includes("JobPosting"));
  if (typeof job?.description !== "string") return null;
  const word = (v: unknown) => (typeof v === "string" ? tidy(v) : "");
  // The description is often a page inside the text, with its tags written out.
  const about = readable(job.description.includes("<") ? job.description : decode(job.description)).text;
  const text = [word(job.title), word(job.hiringOrganization?.name), ...[job.jobLocation ?? []].flat().map((l: any) => word(l?.address?.addressLocality)), about, ...[job.skills ?? [], job.qualifications ?? []].flat().map(word)].filter(Boolean).join("\n");
  return { title: word(job.title), text };
}
