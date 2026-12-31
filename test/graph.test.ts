import { expect, test } from "vitest";
import type { KnowledgeEntity, KnowledgeFact } from "../src/shared/schema.js";
import { makeGraph, MAX_NODES } from "../src/web/graph.js";

const entity = (id: string, type: string, name: string, extra: Partial<KnowledgeEntity> = {}): KnowledgeEntity => ({ id, type, name, owner: false, status: "approved", visibility: "public", removed: false, ...extra });
const fact = (id: string, subjectId: string, relation: string, objectId: string | null, extra: Partial<KnowledgeFact> = {}): KnowledgeFact =>
  ({ id, subjectId, subject: subjectId, relation, objectId, object: objectId, value: objectId ? null : "words", started: null, ended: null, confidence: 1, status: "approved", visibility: "public", effective: "public", evidence: [], ...extra });
const k = {
  entities: [entity("1", "person", "Ada", { owner: true }), entity("2", "project", "Loom"), entity("3", "skill", "Go"), entity("4", "skill", "Loom"), entity("5", "skill", "Gone")],
  facts: [fact("a", "1", "built", "2"), fact("b", "2", "uses", "3"), fact("c", "1", "knows", "4", { status: "proposed" }), fact("d", "2", "description", null), fact("e", "1", "knows", "5", { status: "rejected" })],
};

test("the whole map shows types, how they connect and how much is approved", () => {
  const g = makeGraph(k)!;
  expect(g.nodes.map((n) => [n.id, n.count])).toEqual([["skill", 2], ["project", 1]]);
  expect(g.arcs).toEqual([{ from: 0, to: 1, count: 1, relation: "uses" }]);
  expect(g.patterns).toContainEqual({ from: "project", relation: "uses", to: "skill", count: 1 });
  expect(g.patterns).toContainEqual({ from: "project", relation: "description", to: null, count: 1 });
  expect(g.nodes.map((n) => n.relation)).toEqual(["knows", "built"]);
  expect(g.approved).toBe(.75);
});

test("two entries with one name stay apart", () => {
  const g = makeGraph(k, "2")!;
  expect(g.nodes.map((n) => n.id).sort()).toEqual(["1", "3"]);
  expect(g.facts.map((f) => f.id)).toEqual(["a", "b", "d"]);
  expect(makeGraph(k, "4")!.facts.map((f) => f.id)).toEqual(["c"]);
});

test("a type lists all its entries but draws only what fits", () => {
  const many = Array.from({ length: 30 }, (_, i) => entity(`s${i}`, "skill", `Skill ${i}`));
  const g = makeGraph({ entities: [k.entities[0]!, ...many], facts: many.map((e, i) => fact(`f${i}`, "1", "knows", e.id)) }, "type:skill")!;
  expect(g.nodes).toHaveLength(MAX_NODES);
  expect(g.rest).toHaveLength(30);
});

test("an address that leads nowhere draws nothing", () => {
  for (const focus of ["99", "5", "type:planet", "type:%"]) expect(makeGraph(k, focus), focus).toBeNull();
});
