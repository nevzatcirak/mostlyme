import type { Assistant } from "../shared/schema.js";

/** A person's name in front of "assistant". Turkish needs an ending that follows the last vowel: Ada'nın, Nevzat Çırak'ın. */
export function whose(person: string, locale: Assistant["locale"]) {
  if (locale !== "tr") return person;
  const letters = person.trim().toLocaleLowerCase("tr").replace(/[^\p{L}]/gu, "");
  const vowel = letters.match(/[aıeiouöüâîû]/g)?.at(-1);
  if (!vowel) return `${person}'in`;
  const ending = "aıâ".includes(vowel) ? "ın" : "eiî".includes(vowel) ? "in" : "ouû".includes(vowel) ? "un" : "ün";
  return `${person}'${letters.endsWith(vowel) ? "n" : ""}${ending}`;
}
