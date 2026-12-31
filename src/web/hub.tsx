import { useState, type CSSProperties } from "react";
import { along, bend, place, type Arc } from "./graph.js";
import { Icon, type IconName } from "./icons.js";
import { useNames } from "./names.js";

const ICONS: Record<string, IconName> = { person: "person", organization: "organization", project: "project", skill: "skills", publication: "publication", certification: "certification", language: "language", group: "group", school: "school", technology: "technology", standard: "standard", programming_language: "code", event: "calendar", award: "star" };
const icon = (type: string | undefined): IconName => (type && Object.hasOwn(ICONS, type) ? ICONS[type]! : "tag");

export type Spoke = { id: string; label: string; type?: string; relation: string | null; note?: string; /** For screen readers. */ said?: string; open?: boolean; /** Not linked to the middle itself. */ far?: boolean } & ({ href: string } | { onClick?: () => void; disabled?: boolean });

/** One thing in the middle and what belongs to it around it. `part` fills the ring, from 0 to 100. */
export function Hub({ title, note, part, nodes, arcs }: { title: string; note?: string; part: number; nodes: Spoke[]; arcs: Arc[] }) {
  const names = useNames();
  const [over, setOver] = useState<number | null>(null);
  const at = nodes.map((_, i) => place(i, nodes.length));
  const most = Math.max(1, ...arcs.map((a) => a.count));
  const word = (key: string, p: { x: number; y: number }, relation: string, on = false) => <span key={key} className={on ? "line on" : "line"} aria-hidden="true" style={{ left: `${p.x}%`, top: `${p.y}%` }}>{names.line(relation)}</span>;
  return (
    <div className="map">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {at.map((p, i) => !nodes[i]!.far && <path key={i} className={over === i ? "spoke on" : "spoke"} d={`M50 48L${p.x} ${p.y}`} />)}
        {arcs.map((a) => <path key={`${a.from} ${a.to}`} className={over === a.from || over === a.to ? "arc on" : "arc"} d={bend(at[a.from]!, at[a.to]!)} style={{ strokeWidth: 1 + (2.5 * a.count) / most }} />)}
      </svg>
      {nodes.map((n, i) => n.relation && word(n.id, along(at[i]!), n.relation))}
      {over !== null && arcs.filter((a) => a.from === over || a.to === over).map((a) => { const from = at[a.from]!, to = at[a.to]!; return word(`${a.from} ${a.to}`, along({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }), a.relation, true); })}
      <div className="middle" style={{ "--part": `${part}%` } as CSSProperties}><div><h2>{title}</h2>{note && <small>{note}</small>}</div></div>
      <ul>
        {nodes.map((n, i) => {
          const inside = <><span className="dot"><Icon name={icon(n.type)} /></span><span className="name">{n.label}</span>{(n.note || n.said) && <small>{n.note}{n.said && <span className="unseen"> {n.said}</span>}</small>}</>;
          const common = { title: n.label, className: n.open ? "node open" : "node", onPointerEnter: () => setOver(i), onPointerLeave: () => setOver(null), onFocus: () => setOver(i), onBlur: () => setOver(null) };
          return <li key={n.id} style={{ left: `${at[i]!.x}%`, top: `${at[i]!.y}%` }}>{"href" in n ? <a {...common} href={n.href} onClick={() => setOver(null)}>{inside}</a>
            : n.onClick ? <button type="button" {...common} disabled={n.disabled} onClick={n.onClick}>{inside}</button> : <span {...common}>{inside}</span>}</li>;
        })}
      </ul>
    </div>
  );
}
