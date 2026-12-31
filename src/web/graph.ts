import type { Knowledge, KnowledgeEntity, KnowledgeFact, Statement } from "../shared/schema.js";

/** All types there are, almost. They have short names. */
const MAX_TYPES = 12;
/** More circles than this cannot be told apart on a phone. */
export const MAX_NODES = 10;
export type Node = { id: string; href: string; count: number; /** The most common link to the middle, for the words on its line. */ relation: string | null } & ({ kind: "type"; type: string } | { kind: "entity"; entity: KnowledgeEntity });
/** A line between two circles that are not the middle, by position in `nodes`. */
export type Arc = { from: number; to: number; count: number; relation: string };
/** One kind of connection: "publication covers skill". `to` is null when the fact holds words. */
export type Pattern = { from: string; relation: string; to: string | null; count: number };
export type Graph = {
  middle: { kind: "owner" | "entity"; entity: KnowledgeEntity } | { kind: "type"; type: string };
  nodes: Node[]; arcs: Arc[];
  /** Every entry around the middle, when there are more than fit. */
  rest: KnowledgeEntity[];
  facts: KnowledgeFact[]; patterns: Pattern[];
  /** Share of the facts that are approved, from 0 to 1. */
  approved: number;
};

const typeHref = (type: string) => `#knowledge/map/type:${encodeURIComponent(type)}`;
const entityHref = (e: KnowledgeEntity) => `#knowledge/map/${e.id}`;
const share = (facts: KnowledgeFact[]) => facts.length ? facts.filter((f) => f.status === "approved").length / facts.length : 0;

const common = (facts: KnowledgeFact[]) => [...Map.groupBy(facts, (f) => f.relation)].sort(([, a], [, b]) => b.length - a.length)[0]?.[0] ?? null;

/** What to draw: everything around the owner by type, one type with its entries, or one entry with its neighbours. */
export function makeGraph(k: Pick<Knowledge, "entities" | "facts">, focus = ""): Graph | null {
  const facts = k.facts.filter((f) => f.status !== "rejected");
  const byId = new Map(k.entities.map((e) => [e.id, e]));
  const degree = new Map<string, number>();
  for (const f of facts) for (const id of new Set([f.subjectId, f.objectId])) if (id) degree.set(id, (degree.get(id) ?? 0) + 1);
  const owner = k.entities.find((e) => e.owner);
  // An entry that only rejected facts mention is not part of the picture.
  const entries = k.entities.filter((e) => !e.owner && degree.has(e.id));
  const strongest = (list: KnowledgeEntity[]) => [...list].sort((a, b) => degree.get(b.id)! - degree.get(a.id)! || a.name.localeCompare(b.name));
  const entityNodes = (list: KnowledgeEntity[], count: (e: KnowledgeEntity) => number, relation: (e: KnowledgeEntity) => string | null = () => null): Node[] =>
    list.slice(0, MAX_NODES).map((entity) => ({ relation: relation(entity), id: entity.id, href: entity.owner ? "#knowledge/map" : entityHref(entity), kind: "entity", entity, count: count(entity) }));
  /** Lines between circles, whichever way a fact reads. */
  const between = (nodes: Node[], key: (id: string) => string | undefined): Arc[] => {
    const at = new Map(nodes.map((n, i) => [n.id, i]));
    const arcs = new Map<string, Arc>();
    for (const f of facts) {
      const a = at.get(key(f.subjectId) ?? ""), b = f.objectId ? at.get(key(f.objectId) ?? "") : undefined;
      if (a === undefined || b === undefined || a === b) continue;
      const [from, to] = a < b ? [a, b] : [b, a];
      const arc = arcs.get(`${from} ${to}`);
      if (arc) arc.count++; else arcs.set(`${from} ${to}`, { from, to, count: 1, relation: f.relation });
    }
    return [...arcs.values()];
  };
  const same = (id: string) => id;

  if (focus.startsWith("type:")) {
    let type = "";
    try { type = decodeURIComponent(focus.slice(5)); } catch { return null; }
    const all = strongest(entries.filter((e) => e.type === type));
    if (!all.length) return null;
    const nodes = entityNodes(all, (e) => degree.get(e.id)!);
    const own = new Set(all.map((e) => e.id));
    return { middle: { kind: "type", type }, nodes, arcs: between(nodes, same), rest: all, facts: [], patterns: [], approved: share(facts.filter((f) => own.has(f.subjectId) || own.has(f.objectId ?? ""))) };
  }
  if (focus) {
    const entity = byId.get(focus);
    if (!entity || entity.owner || !degree.has(entity.id)) return null;
    const mine = facts.filter((f) => f.subjectId === entity.id || f.objectId === entity.id);
    const near = new Map<string, number>();
    for (const f of mine) { const other = f.subjectId === entity.id ? f.objectId : f.subjectId; if (other && other !== entity.id) near.set(other, (near.get(other) ?? 0) + 1); }
    const all = strongest([...near.keys()].flatMap((id) => byId.get(id) ?? []));
    const nodes = entityNodes(all, (e) => near.get(e.id)!, (e) => common(mine.filter((f) => f.subjectId === e.id || f.objectId === e.id)));
    return { middle: { kind: "entity", entity }, nodes, arcs: between(nodes, same), rest: all, facts: mine, patterns: [], approved: share(mine) };
  }
  if (!owner) return null;
  const nodes: Node[] = [...Map.groupBy(entries, (e) => e.type)].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b)).slice(0, MAX_TYPES)
    .map(([type, list]) => ({ id: type, href: typeHref(type), kind: "type", type, count: list.length, relation: common(facts.filter((f) => f.subjectId === owner.id && byId.get(f.objectId ?? "")?.type === type)) }));
  const patterns = new Map<string, Pattern>();
  for (const f of facts) {
    const from = byId.get(f.subjectId)?.type, to = f.objectId ? byId.get(f.objectId)?.type ?? null : null;
    if (!from) continue;
    const key = JSON.stringify([from, f.relation, to]), known = patterns.get(key);
    if (known) known.count++; else patterns.set(key, { from, relation: f.relation, to, count: 1 });
  }
  return {
    middle: { kind: "owner", entity: owner }, nodes, arcs: between(nodes, (id) => byId.get(id)?.owner ? undefined : byId.get(id)?.type),
    rest: [], facts: [], patterns: [...patterns.values()].sort((a, b) => b.count - a.count), approved: share(facts),
  };
}

/** How many things without a link of their own to the middle are added around it. */
const MAX_FAR = 5;
type Around = { id: string; label: string; type?: string; /** The link to the middle. Null when it is only linked to something else in the picture. */ relation: string | null; /** For those: the link they do have. */ via?: string };
/** The same picture from the facts of one answer. `center` is the name to put in the middle, or else the one most facts mention. */
export function connections(facts: Statement[], center: string) {
  // A project and a standard can carry one name, so the type is part of what identifies them.
  const ends = facts.flatMap((f) => (f.object ? [{ f, a: `${f.subjectType ?? ""}:${f.subject}`, b: `${f.objectType ?? ""}:${f.object}` }] : [])).filter((x) => x.a !== x.b);
  const said = new Map<string, { label: string; type?: string; count: number }>();
  for (const { f, a, b } of ends) for (const [id, label, type] of [[a, f.subject, f.subjectType], [b, f.object!, f.objectType]] as const) { const e = said.get(id); if (e) e.count++; else said.set(id, { label, type, count: 1 }); }
  const fold = (s: string) => s.trim().toLocaleLowerCase("en"), wanted = fold(center);
  const strongest = [...said].sort(([, x], [, y]) => y.count - x.count);
  const middle = (strongest.find(([, e]) => fold(e.label) === wanted) ?? strongest[0])?.[0];
  if (!middle) return null;
  const nodes = new Map<string, Around>();
  for (const { f, a, b } of ends) {
    const id = a === middle ? b : b === middle ? a : null;
    if (id && !nodes.has(id) && nodes.size < MAX_NODES) nodes.set(id, { id, label: said.get(id)!.label, type: said.get(id)!.type, relation: f.relation });
  }
  // One step further, those that sound like the middle first: "Shared Signals Working Group" next to "Shared Signals".
  const near = new Set(nodes.keys()), name = fold(said.get(middle)!.label);
  const far = ends.flatMap(({ f, a, b }) => (near.has(a) && !near.has(b) && b !== middle ? [{ id: b, via: f.relation }] : near.has(b) && !near.has(a) && a !== middle ? [{ id: a, via: f.relation }] : []))
    .map((x) => ({ ...x, alike: fold(said.get(x.id)!.label).includes(name) })).sort((x, y) => Number(y.alike) - Number(x.alike));
  let added = 0;
  for (const { id, via } of far) if (!nodes.has(id) && added < MAX_FAR && nodes.size < MAX_NODES) { nodes.set(id, { id, label: said.get(id)!.label, type: said.get(id)!.type, relation: null, via }); added++; }
  const at = [...nodes.keys()];
  const arcs = ends.flatMap(({ f, a, b }): Arc[] => { const x = at.indexOf(a), y = at.indexOf(b); return x < 0 || y < 0 ? [] : [{ from: Math.min(x, y), to: Math.max(x, y), count: 1, relation: f.relation }]; });
  return { center: said.get(middle)!.label, nodes: [...nodes.values()], arcs: arcs.filter((x, i) => arcs.findIndex((y) => y.from === x.from && y.to === x.to) === i) };
}

/** Where circle `i` of `n` stands, in percent of the drawing. The first is at the top. */
export function place(i: number, n: number) {
  const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
  return { x: 50 + 38 * Math.cos(angle), y: 48 + 38 * Math.sin(angle) };
}
/** Where the words on the line to a circle stand. A circle's name is under it, so above the middle they stand further in. */
export function along(p: { x: number; y: number }) {
  const at = .58 + (.14 * (p.y - 48)) / 38;
  return { x: 50 + (p.x - 50) * at, y: 48 + (p.y - 48) * at };
}
/** A line that bends towards the middle and passes beside it. */
export function bend(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mx = (a.x + b.x) / 2 - 50, my = (a.y + b.y) / 2 - 48, far = Math.hypot(mx, my);
  // Opposite circles have no side to bend to, so take the one at right angles.
  const [cx, cy] = far < 4 ? [(b.y - a.y) * .5, (a.x - b.x) * .5] : [mx * .55, my * .55];
  return `M${a.x} ${a.y}Q${50 + cx} ${48 + cy} ${b.x} ${b.y}`;
}
