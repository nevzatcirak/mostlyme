/** "2024-10" as people write it. Anything else stays as it is. */
export function month(value: string, locale: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  return m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1)).toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" }) : value;
}
/** A period. An end that is not known stays open, and one without a start is a single date. */
export const period = (from: string | null | undefined, to: string | null | undefined, locale: string) =>
  [from ? `${month(from, locale)} –` : "", to ? month(to, locale) : ""].filter(Boolean).join(" ");
