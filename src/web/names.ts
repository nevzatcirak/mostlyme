import { CORE_ENTITY_TYPES, CORE_RELATIONS } from "../shared/schema.js";
import { useT } from "./i18n.js";

/** Words for types and relations. One the owner allowed later is shown as it is. */
export function useNames() {
  const t = useT();
  const words = (s: string) => s.replaceAll("_", " ");
  return {
    relation: (n: string) => ((CORE_RELATIONS as readonly string[]).includes(n) ? t(`relation.${n as (typeof CORE_RELATIONS)[number]}`) : words(n)),
    /** One or two words for the line between two entries. */
    line: (n: string) => ((CORE_RELATIONS as readonly string[]).includes(n) ? t(`line.${n as (typeof CORE_RELATIONS)[number]}`) : words(n)),
    type: (n: string) => ((CORE_ENTITY_TYPES as readonly string[]).includes(n) ? t(`type.${n as (typeof CORE_ENTITY_TYPES)[number]}`) : words(n)),
  };
}
