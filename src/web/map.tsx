import { useMemo, useState } from "react";
import type { Knowledge } from "../shared/schema.js";
import { period } from "./dates.js";
import { bend, makeGraph, MAX_NODES, place, type Node } from "./graph.js";
import { useLocale, useT } from "./i18n.js";
import { Icon, type IconName } from "./icons.js";
import { useNames } from "./names.js";

const ICONS: Record<string, IconName> = { person: "person", organization: "organization", project: "project", skill: "skills", publication: "publication", certification: "certification", language: "language" };
const icon = (type: string): IconName => (Object.hasOwn(ICONS, type) ? ICONS[type]! : "tag");

/** The facts as a picture. Everything in it is also in the lists below, for those who cannot use a picture. */
export function KnowledgeMap({ k, focus }: { k: Knowledge; focus?: string }) {
  const t = useT();
  const { locale } = useLocale();
  const names = useNames();
  const [over, setOver] = useState<number | null>(null);
  const whole = useMemo(() => makeGraph(k), [k]);
  const near = useMemo(() => (focus ? makeGraph(k, focus) : null), [k, focus]);
  const g = near ?? whole;
  if (!g || (!g.nodes.length && !g.facts.length)) return <p className="empty">{t("knowledge.nothing")}</p>;
  const { middle, nodes } = g;
  const title = middle.kind === "type" ? names.type(middle.type) : middle.entity.name;
  const label = (n: Node) => (n.kind === "type" ? names.type(n.type) : n.entity.name);
  const at = nodes.map((_, i) => place(i, nodes.length));
  const most = Math.max(1, ...g.arcs.map((a) => a.count));
  const percent = Math.floor(g.approved * 100);
  return (
    <>
      {near ? <p className="crumb"><a href="#knowledge/map">← {t("map.back")}</a></p> : <p className="lead">{t("map.text")}</p>}
      <div className="map">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {at.map((p, i) => <path key={i} className={over === i ? "spoke on" : "spoke"} d={`M50 48L${p.x} ${p.y}`} />)}
          {g.arcs.map((a) => <path key={`${a.from} ${a.to}`} className={over === a.from || over === a.to ? "arc on" : "arc"} d={bend(at[a.from]!, at[a.to]!)} style={{ strokeWidth: 1 + (2.5 * a.count) / most }} />)}
        </svg>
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
        <ul className="patterns">{g.facts.map((f) => <li key={f.id}><span><b>{f.subject}</b> {names.relation(f.relation)}{f.object && <> <b>{f.object}</b></>}{f.value && <>{f.object ? ", " : " "}{f.value}</>}{(f.started || f.ended) && <> ({period(f.started, f.ended, locale)})</>}</span>{f.status === "proposed" && <a href="#knowledge/review">{t("map.waiting")}</a>}</li>)}</ul></section>}
      {(middle.kind === "type" || g.rest.length > MAX_NODES) && <section className="group"><h2>{t("map.all")}<span className="count">{g.rest.length}</span></h2>
        <ul className="row tight around">{g.rest.map((e) => <li key={e.id}><a className="tag" href={e.owner ? "#knowledge/map" : `#knowledge/map/${e.id}`}>{e.name}</a></li>)}</ul></section>}
    </>
  );
}
