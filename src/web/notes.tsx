import { createContext, useContext, useState, type ReactNode } from "react";
import { CORE_RELATIONS, type Statement } from "../shared/schema.js";
import { period } from "./dates.js";
import { useLocale, useT } from "./i18n.js";

/** What the answer being drawn rests on, and what a visitor may do from inside it. */
export type NotesValue = { facts: Statement[]; base: string; send?: (question: string) => void; busy?: boolean; /** Shows the notes elsewhere, for instance beside the conversation. */ open?: (note: number) => void };
export const NotesContext = createContext<NotesValue>({ facts: [], base: "n" });
export const useNotes = () => useContext(NotesContext);

/** Numbers the facts a claim rests on. Ids that were not delivered with the answer show nothing. */
export function Cite({ ids, required = false }: { ids: readonly unknown[]; /** Say so when nothing backs the claim. */ required?: boolean }) {
  const t = useT();
  const { facts, base, open } = useNotes();
  const [all, setAll] = useState(false);
  const numbers = [...new Set(ids.flatMap((id) => { const i = facts.findIndex((f) => f.id === id); return i < 0 ? [] : [i + 1]; }))];
  if (required && !numbers.length) return <span className="tag bare">{t("answer.unbacked")}</span>;
  // A long row of numbers hides the claim it belongs to, so the rest shows when asked for.
  const more = !all && numbers.length > 3 ? numbers.length - 2 : 0;
  return <>
    {(more ? numbers.slice(0, 2) : numbers).map((n) => <sup key={n}><a href={`#${base}${n}`} aria-label={t("chat.note", { n })} onClick={(e) => {
      // The address after # belongs to the app, so move there without changing it.
      e.preventDefault();
      if (open) return open(n);
      const note = document.getElementById(`${base}${n}`);
      note?.closest("details")?.setAttribute("open", "");
      note?.focus();
    }}>{n}</a></sup>)}
    {more > 0 && <sup><button type="button" aria-label={t("chat.moreNotes", { n: more })} onClick={() => setAll(true)}>+{more}</button></sup>}
  </>;
}

/** One note: the fact in words, and where it comes from. */
export function Note({ fact }: { fact: Statement }): ReactNode {
  const t = useT();
  const relation = (CORE_RELATIONS as readonly string[]).includes(fact.relation) ? t(`relation.${fact.relation as (typeof CORE_RELATIONS)[number]}`) : fact.relation.replaceAll("_", " ");
  const { locale } = useLocale();
  const dates = fact.from || fact.to ? ` (${period(fact.from, fact.to, locale)})` : "";
  return (
    <>
      <b>{fact.subject}</b> {relation} <b>{[fact.object, fact.detail].filter(Boolean).join(", ")}</b>{dates}
      {fact.evidence.basis !== "private_source" && fact.evidence.sources?.length
        ? fact.evidence.sources.map((s) => <small key={s.url}>{safeUrl(s.url) ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}{s.quote !== s.title && s.quote !== s.url && <>: “{s.quote}”</>}</small>)
        : <small>{t(fact.evidence.basis === "private_source" ? "chat.privateSource" : "chat.selfDeclared")}</small>}
      {fact.evidence.basis === "self_declared" && !!fact.evidence.sources?.length && <small>{t("chat.selfDeclared")}</small>}
    </>
  );
}

/** An address is opened only when it is http or https. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try { const u = new URL(raw); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
}
