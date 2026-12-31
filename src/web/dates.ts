/** "2024-10" as people write it. Anything else stays as it is. */
export function month(value: string, locale: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!m) return value;
  const day = new Date(0);
  // Unlike Date.UTC, this does not read the year 50 as 1950.
  day.setUTCFullYear(+m[1]!, +m[2]! - 1, 1);
  return day.toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" });
}
/** For a list: the time today, the day before that. */
export function brief(iso: string, locale: string, now = new Date()) {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(locale, { timeStyle: "short" })
    : d.toLocaleDateString(locale, { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}
/** A period. An end that is not known stays open, and one without a start, or that ends as it starts, is a single date. */
export const period = (from: string | null | undefined, to: string | null | undefined, locale: string) =>
  [from && from !== to ? `${month(from, locale)} –` : "", to ? month(to, locale) : ""].filter(Boolean).join(" ");
/** Whether something with this end lies behind us. "2016" is over when 2016 is, "2016-07" when that month is. No end means it goes on. */
export const isOver = (ended: string | null | undefined, now = new Date()) => !!ended && ended < now.toISOString().slice(0, ended.length);
