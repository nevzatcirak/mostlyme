import { CORE_ENTITY_TYPES, CORE_RELATIONS } from "../shared/schema.js";
import { useT } from "./i18n.js";

const PAST = ["works_at", "member_of", "volunteered_at"] as const;
type Past = (typeof PAST)[number];

/** Words for types and relations. One the owner allowed later is shown as it is. */
export function useNames() {
  const t = useT();
  const words = (s: string) => s.replaceAll("_", " ");
  // The end date decides the tense: somebody who left does not "work at" a company.
  const past = (n: string): n is Past => (PAST as readonly string[]).includes(n);
  return {
    relation: (n: string, over = false) => (over && past(n) ? t(`relation.past.${n}`) : (CORE_RELATIONS as readonly string[]).includes(n) ? t(`relation.${n as (typeof CORE_RELATIONS)[number]}`) : words(n)),
    /** One or two words for the line between two entries. */
    line: (n: string, over = false) => (over && past(n) ? t(`line.past.${n}`) : (CORE_RELATIONS as readonly string[]).includes(n) ? t(`line.${n as (typeof CORE_RELATIONS)[number]}`) : words(n)),
    type: (n: string) => ((CORE_ENTITY_TYPES as readonly string[]).includes(n) ? t(`type.${n as (typeof CORE_ENTITY_TYPES)[number]}`) : words(n)),
  };
}
