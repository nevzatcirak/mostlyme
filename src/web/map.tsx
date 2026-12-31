import { useMemo, useState } from "react";
import { CORE_ENTITY_TYPES, familyOf } from "../shared/ontology.js";
import { VISIBILITIES, type Knowledge, type KnowledgeEntity, type TypeChange } from "../shared/schema.js";
import { api } from "./api.js";
import { period } from "./dates.js";
import { along, bend, makeGraph, MAX_NODES, place, type Node } from "./graph.js";
import { useLocale, useT } from "./i18n.js";
import { Icon, type IconName } from "./icons.js";
import { useNames } from "./names.js";
import { Notice, Sheet, useAction } from "./ui.js";

const ICONS: Record<string, IconName> = { person: "person", organization: "organization", project: "project", skill: "skills", publication: "publication", certification: "certification", language: "language", group: "group", school: "school", technology: "technology", standard: "standard", programming_language: "code", event: "calendar", award: "star" };
const icon = (type: string): IconName => (Object.hasOwn(ICONS, type) ? ICONS[type]! : "tag");

/** The facts as a picture. Everything in it is also in the lists below, for those who cannot use a picture. */
export function KnowledgeMap({ k, focus, refresh }: { k: Knowledge; focus?: string; refresh(): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const names = useNames();
  const [over, setOver] = useState<number | null>(null);
  const [gone, setGone] = useState<KnowledgeEntity | null>(null);
  const [sorting, setSorting] = useState(false);
  const action = useAction();
  const whole = useMemo(() => makeGraph(k), [k]);
  const near = useMemo(() => (focus ? makeGraph(k, focus) : null), [k, focus]);
  const g = near ?? whole;
  if (!g || (!g.nodes.length && !g.facts.length && !gone)) return <p className="empty">{t("knowledge.nothing")}</p>;
  const { middle, nodes } = g;
  const title = middle.kind === "type" ? names.type(middle.type) : middle.entity.name;
  const label = (n: Node) => (n.kind === "type" ? names.type(n.type) : n.entity.name);
  const at = nodes.map((_, i) => place(i, nodes.length));
  const most = Math.max(1, ...g.arcs.map((a) => a.count));
  const percent = Math.floor(g.approved * 100);
  return (
    <>
      {gone && <p role="status" className="notice undo"><span>{t("map.removed", { name: gone.name })}</span><button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api(`/knowledge/entities/${gone.id}/restore`, "POST"); await refresh(); location.hash = `#knowledge/map/${gone.id}`; setGone(null); })}>{t("map.undo")}</button></p>}
      <Notice code={action.error} />
      {near ? <div className="map-head"><p className="crumb"><a href={middle.kind === "entity" ? `#knowledge/map/type:${middle.entity.type}` : "#knowledge/map"}>← {middle.kind === "entity" ? names.type(middle.entity.type) : t("map.back")}</a></p>
        {middle.kind === "entity" && <EntityTools entity={middle.entity} refresh={refresh} onRemoved={() => { setGone(middle.entity as KnowledgeEntity); location.hash = "#knowledge/map"; }} />}</div>
        : <div className="map-head"><p className="lead">{t("map.text")}</p><button type="button" onClick={() => setSorting(true)}>{t("map.sort")}</button></div>}
      {sorting && <Sheet title={t("map.sort")} onClose={() => setSorting(false)}><Sort refresh={refresh} onDone={() => setSorting(false)} /></Sheet>}
      <div className="map">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {at.map((p, i) => <path key={i} className={over === i ? "spoke on" : "spoke"} d={`M50 48L${p.x} ${p.y}`} />)}
          {g.arcs.map((a) => <path key={`${a.from} ${a.to}`} className={over === a.from || over === a.to ? "arc on" : "arc"} d={bend(at[a.from]!, at[a.to]!)} style={{ strokeWidth: 1 + (2.5 * a.count) / most }} />)}
        </svg>
        {nodes.map((n, i) => { const p = along(at[i]!); return n.relation && <span key={n.id} className="line" aria-hidden="true" style={{ left: `${p.x}%`, top: `${p.y}%` }}>{names.line(n.relation)}</span>; })}
        {over !== null && g.arcs.filter((a) => a.from === over || a.to === over).map((a) => { const from = at[a.from]!, to = at[a.to]!; const p = along({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }); return <span key={`${a.from} ${a.to}`} className="line on" aria-hidden="true" style={{ left: `${p.x}%`, top: `${p.y}%` }}>{names.line(a.relation)}</span>; })}
        <div className="middle" style={{ "--part": `${percent}%` } as React.CSSProperties}>
          <div><h2>{title}</h2><small>{t("map.approved", { percent })}</small></div>
        </div>
        <ul>
          {nodes.map((n, i) => {
            const type = n.kind === "type" ? n.type : n.entity.type;
            const open = n.kind === "entity" && n.entity.status === "proposed";
            return (
              <li key={n.id} style={{ left: `${at[i]!.x}%`, top: `${at[i]!.y}%` }}>
                <a href={n.href} className={open ? "open" : undefined} title={label(n)} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(i)} onBlur={() => setOver(null)} onClick={() => setOver(null)}>
                  <span className="dot"><Icon name={icon(type)} /></span>
                  <span className="name">{label(n)}</span><small>{n.count}{open && <span className="unseen"> {t("map.waiting")}</span>}</small>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
      {g.rest.length > MAX_NODES && <p>{t("map.shown", { count: MAX_NODES })}</p>}
      {g.patterns.length > 0 && <section className="group"><h2>{t("map.connections")}</h2><p>{t("map.connectionsText")}</p>
        <ul className="patterns">{g.patterns.map((p) => <li key={`${p.from} ${p.relation} ${p.to}`}><span><b>{names.type(p.from)}</b> {names.relation(p.relation)} {p.to ? <b>{names.type(p.to)}</b> : <i>{t("map.words")}</i>}</span><span className="count">{p.count}</span></li>)}</ul></section>}
      {g.facts.length > 0 && <section className="group"><h2>{t("map.facts")}</h2>
        <ul className="patterns">{g.facts.map((f) => <li key={f.id}><span><b>{f.subject}</b> {names.relation(f.relation)}{f.object && <> <b>{f.object}</b></>}{f.value && <>{f.object ? ", " : " "}{f.value}</>}{(f.started || f.ended) && <> ({period(f.started, f.ended, locale)})</>}{f.status === "proposed" && <> <a href="#knowledge/review">{t("map.waiting")}</a></>}</span><button type="button" className="quiet square" disabled={action.busy} aria-label={t("map.rejectFact")} title={t("map.rejectFact")} onClick={() => action.run(async () => { await api("/knowledge/review", "POST", { decision: "reject", ids: [f.id] }); await refresh(); })}><Icon name="close" /></button></li>)}</ul></section>}
      {(middle.kind === "type" || g.rest.length > MAX_NODES) && <section className="group"><h2>{t("map.all")}<span className="count">{g.rest.length}</span></h2>
        <ul className="row tight around">{g.rest.map((e) => <li key={e.id}><a className="tag" href={e.owner ? "#knowledge/map" : `#knowledge/map/${e.id}`}>{e.name}</a></li>)}</ul></section>}
    </>
  );
}

/** What the owner can do with one entry without leaving the map. */
export function EntityTools({ entity, refresh, onRemoved }: { entity: KnowledgeEntity; refresh(): Promise<void>; onRemoved?(): void }) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const act = (work: () => Promise<unknown>) => action.run(async () => { await work(); await refresh(); });
  // A project does not turn into a person, but a type the owner allowed earlier may move anywhere.
  const family = familyOf(entity.type), known = (CORE_ENTITY_TYPES as readonly string[]).includes(entity.type);
  const types = !known ? [entity.type, ...CORE_ENTITY_TYPES] : entity.type === "language" ? ["language", "programming_language"] : family;
  return (
    <div className="tools">
      <Notice code={action.error} />
      {types.length > 1 && <select aria-label={t("map.typeOf", { name: entity.name })} value={entity.type} disabled={action.busy} onChange={(e) => act(() => api("/knowledge/sort", "PUT", { changes: [{ id: entity.id, to: e.target.value }] }))}>{types.map((x) => <option key={x} value={x}>{names.type(x)}</option>)}</select>}
      {entity.status === "approved" && <select aria-label={t("knowledge.whoSees", { name: entity.name })} value={entity.visibility} disabled={action.busy} onChange={(e) => act(() => api(`/knowledge/entities/${entity.id}`, "PUT", { visibility: e.target.value }))}>{VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}</select>}
      <button type="button" className="danger" disabled={action.busy} aria-label={t("knowledge.removeNamed", { title: entity.name })} onClick={() => action.run(async () => { await api(`/knowledge/entities/${entity.id}`, "DELETE"); onRemoved?.(); await refresh(); })}><Icon name="trash" />{t("map.remove")}</button>
    </div>
  );
}

/** Suggests other types for what is already there. The owner decides. */
function Sort({ refresh, onDone }: { refresh(): Promise<void>; onDone(): void }) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const [found, setFound] = useState<TypeChange[] | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const changes = (found ?? []).filter((c) => !off.has(c.id));
  if (!found) return <><p>{t("map.sortText")}</p><Notice code={action.error} /><button type="button" className="primary" disabled={action.busy} onClick={() => action.run(async () => setFound((await api<{ changes: TypeChange[] }>("/knowledge/sort", "POST")).changes))}>{t(action.busy ? "map.sorting" : "map.sortStart")}</button></>;
  if (!found.length) return <p role="status">{t("map.sorted")}</p>;
  return (
    <>
      <p role="status">{t("map.sortFound", { count: found.length })}</p>
      <ul className="patterns">{found.map((c) => <li key={c.id}><label className="check"><input type="checkbox" checked={!off.has(c.id)} onChange={() => setOff((now) => { const next = new Set(now); if (!next.delete(c.id)) next.add(c.id); return next; })} /><span>{c.name}<small>{names.type(c.from)} → {names.type(c.to)}</small></span></label></li>)}</ul>
      <Notice code={action.error} />
      <button type="button" className="primary" disabled={action.busy || !changes.length} onClick={() => action.run(async () => { await api("/knowledge/sort", "PUT", { changes: changes.map(({ id, to }) => ({ id, to })) }); await refresh(); onDone(); })}>{t("map.sortApply", { count: changes.length })}</button>
    </>
  );
}
