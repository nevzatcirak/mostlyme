/** What the owner's own account tells about what works. Plain arithmetic, no model: the numbers are the same for every question. */

export type PostRow = { url: string; kind: string; caption: string; at: string | Date; stats: Record<string, number>; detail: Record<string, number>; /** Views about a week ago, when that is known. */ before: number | null };
export type DayRow = { day: string; followers: number | null; numbers: Record<string, number> };

const DAY = 86_400_000, LOOKBACK = 180, TOP = 5;
/** Rates of a post hardly anybody saw say nothing. */
const ENOUGH = 100;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const median = (values: number[], digits = 0) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
  const middle = sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2, scale = 10 ** digits;
  return Math.round(middle * scale) / scale;
};
const round = (n: number) => Math.round(n * 10) / 10;
const numbers = (values: (number | null | undefined)[]) => values.filter((v): v is number => typeof v === "number");

export function analyze({ posts, days, audience, now, span, zone }: { posts: PostRow[]; days: DayRow[]; audience: object; now: Date; span: number; zone: string }) {
  const end = now.getTime(), start = end - span * DAY;
  // The account is counted in whole days, which end at midnight UTC.
  const today = Math.floor(end / DAY) * DAY;
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", hourCycle: "h23" });
  const all = posts.map((p) => {
    const at = new Date(p.at), parts = Object.fromEntries(local.formatToParts(at).map((x) => [x.type, x.value]));
    const reach = p.stats.reach, rate = (n?: number) => (reach !== undefined && reach >= ENOUGH && n !== undefined ? round((n / reach) * 1000) : null);
    return {
      time: at.getTime(), weekday: parts.weekday!, hour: Number(parts.hour), kind: p.kind, views: p.stats.views ?? null,
      saveRate: rate(p.stats.saved), shareRate: rate(p.stats.shares), follows: p.detail.follows ?? null, watch: p.detail.avgWatchSeconds ?? null,
      gained: p.before === null || p.stats.views === undefined ? null : p.stats.views - p.before,
      shown: { address: p.url, kind: p.kind, text: p.caption.slice(0, 300), shared: at.toISOString(), daysOld: Math.floor((end - at.getTime()) / DAY), numbers: { ...p.stats, ...p.detail } },
    };
  });
  type Post = (typeof all)[number];

  const group = (list: Post[]) => ({
    posts: list.length, medianViews: median(numbers(list.map((p) => p.views))),
    medianSavesPer1000Reached: median(numbers(list.map((p) => p.saveRate)), 1), medianSharesPer1000Reached: median(numbers(list.map((p) => p.shareRate)), 1),
  });
  const split = (key: (p: Post) => string, order?: string[]) => {
    const groups = Map.groupBy(all.filter((p) => p.time >= end - LOOKBACK * DAY && p.views !== null), key);
    const keys = order ? order.filter((k) => groups.has(k)) : [...groups.keys()].sort();
    return Object.fromEntries(keys.map((k) => [k, group(groups.get(k)!)]));
  };
  const top = (value: (p: Post) => number | null) => all.filter((p) => p.time >= start && (value(p) ?? 0) > 0).sort((a, b) => value(b)! - value(a)!).slice(0, TOP).map((p) => p.shown);

  const between = (from: number, to: number) => {
    const list = days.filter((d) => { const t = Date.parse(d.day); return t >= from && t < to; });
    const sum = (name: string) => { const found = numbers(list.map((d) => d.numbers[name])); return found.length ? found.reduce((a, b) => a + b, 0) : null; };
    // A day more on purpose: what was gained is the count at the end less the count at the start.
    const followers = days.filter((d) => { const t = Date.parse(d.day); return d.followers !== null && t >= from && t <= to; }).sort((a, b) => a.day.localeCompare(b.day));
    return {
      daysKnown: list.filter((d) => d.numbers.views !== undefined).length,
      views: sum("views"), interactions: sum("total_interactions"), likes: sum("likes"), comments: sum("comments"), saves: sum("saves"), shares: sum("shares"),
      medianDailyReach: median(numbers(list.map((d) => d.numbers.reach))),
      followersGained: followers.length > 1 ? followers.at(-1)!.followers! - followers[0]!.followers! : null, followersKnownSince: followers[0]?.day ?? null,
    };
  };
  const period = (from: number, to: number, days: [from: number, to: number]) => ({ from: new Date(from).toISOString().slice(0, 10), to: new Date(to).toISOString().slice(0, 10), account: between(...days), published: group(all.filter((p) => p.time >= from && p.time < to)) });

  return {
    period: period(start, end, [today - span * DAY, today]), before: period(start - span * DAY, start, [today - 2 * span * DAY, today - span * DAY]),
    top: { byViews: top((p) => p.views), bySavesPerReach: top((p) => p.saveRate), bySharesPerReach: top((p) => p.shareRate), byNewFollowers: top((p) => p.follows), reelsByWatchTime: top((p) => p.watch) },
    growingThisWeek: all.filter((p) => (p.gained ?? 0) > 0).sort((a, b) => b.gained! - a.gained!).slice(0, TOP).map((p) => ({ ...p.shown, viewsGained: p.gained })),
    lastHalfYear: { byKind: split((p) => p.kind), byWeekday: split((p) => p.weekday, WEEKDAYS), byHour: split((p) => { const h = p.hour - (p.hour % 3); return `${String(h).padStart(2, "0")}-${String(h + 3).padStart(2, "0")}`; }), timeZone: zone },
    audience,
    howToRead: [
      "Numbers of a post are its total so far, so a recent one had less time. Compare posts of a similar age.",
      "Groups with fewer than about five posts are chance, not a pattern. Say so instead of recommending a time or format from them.",
      "`daysKnown` tells how many days of a period have numbers. Do not compare periods when one is mostly missing.",
      "A missing number is unknown, not zero. Views per post are known for the newest 50 posts at each reading.",
      "`skipRate` is the share of views that left a reel within its first three seconds, as Instagram gives it.",
    ],
  };
}
