import { Component, Fragment, Suspense, lazy, useId, type ReactNode } from "react";
import { readable, splitAnswer } from "../shared/answer.js";
import { readLink, type Link } from "../shared/links.js";
import type { ChatMessage } from "../shared/schema.js";
import { useT } from "./i18n.js";
import { Cite, Note, NotesContext, safeUrl } from "./notes.js";

// The component runtime is large, so it is fetched only for an answer that has a component.
const Blocks = lazy(() => import("./components.js"));

/** An answer: text and, when the model used one, components. A visitor gets the addresses that belong to it, the owner numbered notes. Shows the same after a reload. */
export function Answer({ message, links = [], send, busy, proof = false }: { message: ChatMessage; links?: Link[]; send?: (question: string) => void; busy?: boolean; /** For the owner, who sees what each claim rests on. */ proof?: boolean }) {
  const t = useT();
  const base = useId();
  const number = new Map(message.facts.map((f, i) => [f.id, i + 1]));
  // Only addresses the owner gave can be opened. A model can be talked into writing any other.
  const known = new Map([...links.map((l) => l.url), ...message.facts.flatMap((f) => [...(f.relation === "link" && f.detail ? [f.detail] : []), ...(f.evidence.basis === "private_source" ? [] : (f.evidence.sources ?? []).map((s) => s.url))])].map((url) => [same(url), same(url)]));
  // "ada.example" in a sentence opens too, when it is one of those.
  const spoken = [...known.keys()].map(short).filter((x) => x.includes(".")).sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const bareOnes = spoken.length ? new RegExp(`(?<![\\w@./-])((?:www\\.)?(?:${spoken.join("|")}))(?![\\w/@-]|\\.\\w)`, "gi") : null;
  const words = (text: string): ReactNode => bareOnes ? text.split(bareOnes).map((x, i) => { const to = i % 2 ? leadsTo(`https://${x}`) : undefined; return to ? <a key={i} href={to} target="_blank" rel="noreferrer">{x}</a> : x; }) : text;
  const more = proof ? [] : addresses(message);
  const leadsTo = (url: string | undefined) => url && known.get(same(url));
  const inline = (text: string): ReactNode => text.split(/(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/(?:[^\s()]|\([^\s()]*\))+\)|https?:\/\/(?:[^\s<>"()[\]]|\([^\s()]*\))+|\s?\[f\d+\])/g).map((part, i) => {
    const named = /^\[([^\]]+)\]\((.+)\)$/.exec(part), bare = /^https?:/.test(part) ? (leadsTo(part) ? [part, part, ""] : /^(.*?)([.,;:!?*]*)$/.exec(part)!) : null;
    const to = leadsTo(named?.[2] ?? bare?.[1]);
    if (named) return to ? <a key={i} href={to} target="_blank" rel="noreferrer">{named[1]}</a> : <Fragment key={i}>{named[1]}</Fragment>;
    if (bare) return to ? <Fragment key={i}><a href={to} target="_blank" rel="noreferrer">{bare[1]!.replace(/^https?:\/\//, "")}</a>{bare[2]}</Fragment> : <Fragment key={i}>{part}</Fragment>;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <b key={i}>{words(part.slice(2, -2))}</b>;
    const id = /^\s?\[(f\d+)\]$/.exec(part)?.[1];
    if (!id) return <Fragment key={i}>{words(part)}</Fragment>;
    return number.has(id) ? <Cite key={i} ids={[id]} /> : null;
  });
  return (
    <NotesContext value={{ facts: message.facts, base, send, busy, proof }}>
      {splitAnswer(message.content).map((part, k) => part.kind === "ui"
        ? <Safely key={k} code={part.code}><Suspense fallback={<Words code={part.code} />}><Blocks code={part.code} /></Suspense></Safely>
        : part.text.split(/\n{2,}/).map((block, i) => {
          const lines = block.split("\n");
          return lines.every((l) => /^\s*[-*] /.test(l)) ? <ul key={`${k}.${i}`}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>
            : <p key={`${k}.${i}`}>{inline(block.replace(/^#+ /gm, ""))}</p>;
        }))}
      {proof ? message.facts.length > 0 && (
        <details className="notes">
          <summary>{t("chat.evidence", { count: message.facts.length })}</summary>
          <ol>{message.facts.map((f, i) => <li key={f.id} id={`${base}${i + 1}`} tabIndex={-1}><Note fact={f} /></li>)}</ol>
        </details>
      ) : more.length > 0 && <ul className="elsewhere" aria-label={t("answer.links")}>{more.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer">{l.title}</a></li>)}</ul>}
    </NotesContext>
  );
}

const MAX_LINKS = 4;
/** Public pages behind what was said, unless the answer gives them already. */
function addresses({ facts, content }: ChatMessage) {
  const found = new Map<string, { url: string; title: string }>(), given = new Set<string>();
  for (const f of facts) {
    const own = f.relation === "link" ? f.object ?? f.detail : undefined, url = own && safeUrl(own);
    // A card shows the address of the fact it names.
    if (url) { if (content.includes(`"${f.id}"`)) given.add(same(url)); else found.set(same(url), { url, title: f.subject }); }
    if (f.evidence.basis !== "private_source") for (const s of f.evidence.sources ?? []) { const to = safeUrl(s.url); if (to && !found.has(same(to))) found.set(same(to), { url: to, title: s.title }); }
  }
  return [...found].filter(([key, l]) => !given.has(key) && !content.includes(short(l.url))).map(([, l]) => l).slice(0, MAX_LINKS);
}

/** An address as people say it. */
const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "");

/** One spelling for an address, whether or not it ends in a slash. */
const same = (url: string) => readLink(url)?.url ?? url;

/** What can be read of a block that cannot be drawn: its words, as a list. */
export function Words({ code }: { code: string }) {
  const words = readable(code);
  return words.length ? <ul>{words.map((w, i) => <li key={i}>{w}</li>)}</ul> : null;
}

/** A failure inside a component must not take the conversation with it. */
class Safely extends Component<{ code: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error("An answer could not be drawn", e); }
  render() { return this.state.failed ? <Words code={this.props.code} /> : this.props.children; }
}
