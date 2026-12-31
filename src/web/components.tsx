import { Renderer, createLibrary, createParser, defineComponent, useRenderNode } from "@openuidev/react-lang";
import { createContext, Fragment, useContext, type ReactNode } from "react";
import "../shared/schema.js";
import { ID, MAX_QUESTIONS, makeLibrary, readable } from "../shared/answer.js";
import { period } from "./dates.js";
import { connections } from "./graph.js";
import { Hub } from "./hub.js";
import { useLocale, useT } from "./i18n.js";
import { useNames } from "./names.js";
import { Cite, safeUrl, useNotes } from "./notes.js";

// Everything a model writes arrives here as data. It is drawn only as text, through React, and
// only by these components: no HTML, no styles, no images, and addresses only as described in `Link`.
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const Columns = createContext<string[]>([]);

function Children({ of }: { of: unknown }) {
  const render = useRenderNode();
  return <>{list(of).map((n, i) => <Fragment key={i}>{render(n)}</Fragment>)}</>;
}
const Section = ({ title, children }: { title: unknown; children: ReactNode }) => <section className="block"><h3>{text(title)}</h3>{children}</section>;

/** An article's address repeats its title, so a long one shows only the site. */
const label = (href: string) => { const all = href.replace(/^https?:\/\//, ""); return all.length > 50 ? all.split("/")[0] : all; };

/** A project's address is never typed by the model: it names the fact that holds it. */
function Link({ to }: { to: unknown }) {
  const { facts } = useNotes();
  if (typeof to !== "string" || !to.trim()) return null;
  if (!ID.test(to.trim())) return <small>{to}</small>;
  const fact = facts.find((f) => f.id === to.trim());
  if (!fact) return null;
  const addresses = [fact.relation === "link" ? (fact.object ?? fact.detail) : undefined, ...(fact.evidence.basis === "linked" ? fact.evidence.sources.map((s) => s.url) : [])].filter((a): a is string => typeof a === "string" && !!a);
  const raw = addresses[0];
  const href = addresses.map(safeUrl).find(Boolean);
  return href ? <a href={href} target="_blank" rel="noreferrer noopener" title={label(href) === href.replace(/^https?:\/\//, "") ? undefined : href}>{label(href)}</a> : raw ? <small>{raw}</small> : null;
}

/** Only facts are drawn, so there is nothing in it that the model could have made up. */
function ConnectionMap({ props }: { props: { title?: unknown; center?: unknown; facts?: unknown } }) {
  const t = useT();
  const { facts, send, busy } = useNotes();
  const names = useNames();
  const chosen = list(props.facts).flatMap((id) => facts.find((f) => f.id === id) ?? []);
  const g = connections(chosen, text(props.center));
  if (!g) return null;
  return (
    <Section title={props.title}>
      <Hub title={g.center} part={100} arcs={g.arcs} nodes={g.nodes.map(({ via, ...n }) => ({ ...n, far: !n.relation, note: via && names.line(via), said: n.relation ? names.line(n.relation) : undefined, ...(send ? { onClick: () => send(t("answer.tellMore", { name: n.label })), disabled: busy } : {}) }))} />
      <p><Cite required ids={chosen.map((f) => f.id)} /></p>
    </Section>
  );
}

function FollowUps({ props }: { props: { questions?: unknown } }) {
  const t = useT();
  const { send, busy } = useNotes();
  const questions = list(props.questions).map(text).map((q) => q.trim().slice(0, 200)).filter(Boolean).slice(0, MAX_QUESTIONS);
  // Nobody can ask from here, for instance when the owner reads an old conversation.
  if (!questions.length || !send) return null;
  return (
    <section className="block">
      <h3>{t("answer.next")}</h3>
      <ul className="asks">{questions.map((q) => <li key={q}><button type="button" disabled={busy} onClick={() => send(q)}>{q}</button></li>)}</ul>
    </section>
  );
}

const library = makeLibrary(defineComponent, createLibrary as any, {
  TimelineItem: ({ props }: any) => {
    const { locale } = useLocale();
    return <li>
      {props.from || props.to ? <time>{period(text(props.from), text(props.to), locale)}</time> : null}
      <p><strong>{text(props.title)}</strong> {text(props.place)}<Cite required ids={list(props.facts)} /></p>
    </li>;
  },
  Timeline: ({ props }: any) => <Section title={props.title}><ol className="timeline"><Children of={props.items} /></ol></Section>,
  Project: ({ props }: any) => (
    <li className="card">
      <h4>{text(props.name)}<Cite required ids={list(props.facts)} /></h4>
      <p>{text(props.description)}</p>
      {list(props.technologies).length > 0 && <ul className="row tight techs">{list(props.technologies).map((x, i) => <li key={i} className="tag">{text(x)}</li>)}</ul>}
      <Link to={props.link} />
    </li>
  ),
  Projects: ({ props }: any) => <Section title={props.title}><ul className="cards"><Children of={props.items} /></ul></Section>,
  Row: ({ props }: any) => {
    const columns = useContext(Columns);
    return <tr><th scope="row">{text(props.label)}<Cite required ids={list(props.facts)} /></th>{list(props.cells).slice(0, columns.length || 8).map((c, i) => <td key={i} data-label={columns[i]}>{text(c)}</td>)}</tr>;
  },
  CompareTable: ({ props }: any) => {
    const t = useT();
    let columns = list(props.columns).map(text), corner = "";
    // Some models also name the column of the labels.
    const cells = list(props.rows).map((r: any) => list(r?.props?.cells).length);
    // Only when every row says so; a single short row just has an empty end.
    if (cells.length && cells.every((n) => n > 0 && n === columns.length - 1)) { corner = columns[0]!; columns = columns.slice(1); }
    return (
      <Section title={props.title}>
        <div className="compare-box"><table className="compare">
          <caption className="unseen">{text(props.title)}</caption>
          <thead><tr>{corner ? <th scope="col">{corner}</th> : <td><span className="unseen">{t("answer.row")}</span></td>}{columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
          <tbody><Columns value={columns}><Children of={props.rows} /></Columns></tbody>
        </table></div>
      </Section>
    );
  },
  Group: ({ props }: any) => (
    <li><h4>{text(props.name)}<Cite required ids={list(props.facts)} /></h4>
      <ul className="row tight techs">{list(props.skills).map((s, i) => <li key={i} className="tag">{text(s)}</li>)}</ul></li>
  ),
  Skills: ({ props }: any) => <Section title={props.title}><ul className="groups"><Children of={props.groups} /></ul></Section>,
  Requirement: ({ props }: any) => {
    const t = useT();
    const { facts } = useNotes();
    const ids = list(props.facts), backed = ids.some((id) => facts.some((f) => f.id === id));
    // Whatever the model says, without a fact it is not known.
    const level = backed && (props.level === "yes" || props.level === "partly") ? props.level as "yes" | "partly" : "unknown";
    return <li><p><strong>{text(props.name)}</strong><Cite ids={ids} /></p><span className={`level ${level}`}>{t(`match.${level}`)}</span><small>{text(props.note)}</small></li>;
  },
  Match: ({ props }: any) => {
    const t = useT();
    const { facts } = useNotes();
    const needs = list(props.items).map((r: any) => r?.props).filter(Boolean);
    const backed = needs.filter((p) => ["yes", "partly"].includes(p.level) && list(p.facts).some((id) => facts.some((f) => f.id === id))).length;
    return <Section title={props.title}><p>{t("match.count", { backed, all: needs.length })}</p><ul className="fit"><Children of={props.items} /></ul><small>{t("match.about")}</small></Section>;
  },
  ConnectionMap,
  FollowUps,
  Answer: ({ props }: any) => <div className="blocks"><Children of={props.blocks} /></div>,
});
const schema = library.toJSONSchema();

/** Draws what can be drawn. What cannot is given back as readable words. */
export default function Blocks({ code }: { code: string }) {
  const t = useT();
  const parsed = createParser(schema, library.root).parse(code);
  const words = readable(code);
  if (!parsed.root) return words.length ? <ul>{words.map((w, i) => <li key={i}>{w}</li>)}</ul> : null;
  const broken = parsed.meta.errors.some((e) => e.severity !== "warning");
  return (
    <>
      <Renderer response={code} library={library} isStreaming={false} />
      {broken && words.length > 0 && <details><summary>{t("answer.partial")}</summary><ul>{words.map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
    </>
  );
}
