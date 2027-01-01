/** Letters without their marks and the two Turkish i's as one, so "tusas" finds "TUSAŞ" and "istanbul" finds "İstanbul". */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[İIı]/g, "i").toLowerCase();

/** Says whether a text has every word that was typed, in any order. Without words everything fits. */
export function finder(typed: string): (...texts: (string | null | undefined)[]) => boolean {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  return (...texts) => { const all = fold(texts.filter(Boolean).join(" ")); return words.every((w) => all.includes(w)); };
}
