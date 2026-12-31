import { z } from "./zod.js";

/**
 * The fixed set of components an answer may use. The model writes OpenUI Lang
 * with these; the server and the browser build the same library from this list,
 * the browser adding renderers. Nothing else can be drawn.
 */
export const FENCE = "openui-lang";
export const MAX_QUESTIONS = 4;

const facts = z.array(z.string()).describe("ids of the facts behind this, like \"f12\"; never invent one");

type Define = (c: { name: string; props: any; description: string; component: any }) => any;
type Make = (c: { components: any[]; root: string }) => any;
export type Renderers = Partial<Record<(typeof NAMES)[number], any>>;
export const NAMES = ["TimelineItem", "Timeline", "Project", "Projects", "Row", "CompareTable", "Group", "Skills", "Requirement", "Match", "ConnectionMap", "FollowUps", "Answer"] as const;

export function makeLibrary(define: Define, create: Make, render: Renderers = {}) {
  const d = (name: (typeof NAMES)[number], description: string, props: Record<string, z.ZodType>) =>
    define({ name, description, props: z.object(props), component: render[name] ?? null });
  const item = d("TimelineItem", "One step of a timeline: a job, a study or a milestone.", {
    title: z.string(), facts, place: z.string().optional(), from: z.string().optional().describe("year or date"), to: z.string().optional(),
  });
  const timeline = d("Timeline", "Work and education over time, newest first.", { title: z.string(), items: z.array(item.ref) });
  const project = d("Project", "One project. `link` is the id of the fact that holds its address, not an address.", {
    name: z.string(), description: z.string(), facts, technologies: z.array(z.string()).optional(), link: z.string().optional(),
  });
  const projects = d("Projects", "Project cards.", { title: z.string(), items: z.array(project.ref) });
  const row = d("Row", "One row of a comparison; one cell per column.", { label: z.string(), cells: z.array(z.string()), facts });
  const table = d("CompareTable", "A comparison of several things side by side. Columns name the cells, not the labels of the rows.", { title: z.string(), columns: z.array(z.string()), rows: z.array(row.ref) });
  const group = d("Group", "A named group of skills.", { name: z.string(), skills: z.array(z.string()), facts });
  const skills = d("Skills", "Skills grouped by area.", { title: z.string(), groups: z.array(group.ref) });
  const need = d("Requirement", "One thing a job asks for. `level` is \"yes\" when the facts show it, \"partly\" when they show something close, \"unknown\" when you have no fact about it. `note` says in one short sentence what the facts show, or what is missing.", {
    name: z.string(), level: z.enum(["yes", "partly", "unknown"]), note: z.string(), facts,
  });
  const match = d("Match", "What a job description asks for next to what is known. Give the requirements in its order, the most important ones first.", { title: z.string(), items: z.array(need.ref) });
  const web = d("ConnectionMap", "A small map of one thing and what it is connected to, drawn from the facts alone. `center` is a name exactly as it stands in those facts.", { title: z.string(), center: z.string(), facts });
  const ups = d("FollowUps", `Up to ${MAX_QUESTIONS} short questions the visitor may want to ask next. Each becomes a button that sends it.`, { questions: z.array(z.string()) });
  const answer = d("Answer", "The root. Lists the blocks in order.", { blocks: z.array(z.union([timeline.ref, projects.ref, table.ref, skills.ref, match.ref, web.ref, ups.ref])) });
  return create({ components: [item, timeline, project, projects, row, table, group, skills, need, match, web, ups, answer], root: "Answer" });
}

export const ID = /^f\d+$/;

/** Splits a quoted OpenUI Lang string literal at `i` (a quote) and returns where it ends and what it says. */
function literal(code: string, i: number) {
  const q = code[i]!;
  let j = i + 1, value = "";
  while (j < code.length && code[j] !== q) {
    if (code[j] === "\\" && j + 1 < code.length) {
      const e = code[j + 1]!;
      if (q === '"' && e === "u" && /^[0-9a-fA-F]{4}$/.test(code.slice(j + 2, j + 6))) { value += String.fromCharCode(parseInt(code.slice(j + 2, j + 6), 16)); j += 6; continue; }
      value += e === "n" ? "\n" : e === "t" ? "\t" : e; j += 2;
    } else value += code[j++];
  }
  return { end: Math.min(j + 1, code.length), value, closed: code[j] === q };
}

/**
 * Walks OpenUI Lang the way its own tokenizer does: both quote styles, backslash escapes,
 * // and # comments outside strings. `edit` may replace the text of a string literal.
 */
export function mapStrings(code: string, edit: (value: string) => string): string {
  let out = "";
  for (let i = 0; i < code.length;) {
    const c = code[i]!;
    if (c === '"' || c === "'") {
      const s = literal(code, i);
      const next = edit(s.value);
      out += next === s.value ? code.slice(i, s.end) : JSON.stringify(next);
      i = s.end;
    } else if (c === "#" || (c === "/" && code[i + 1] === "/")) {
      const nl = code.indexOf("\n", i);
      const end = nl < 0 ? code.length : nl;
      out += code.slice(i, end); i = end;
    } else out += code[i++];
  }
  return out;
}

/** The words in a program, for when it cannot be drawn. */
export function readable(code: string): string[] {
  const found: string[] = [];
  mapStrings(code, (v) => { if (v.trim() && !ID.test(v.trim()) && !/^https?:\/\//.test(v.trim())) found.push(v.trim()); return v; });
  return found;
}

export type Part = { kind: "text"; text: string } | { kind: "ui"; code: string; closed: boolean };
/** Cuts an answer into plain text and OpenUI Lang blocks. A block that is not closed was cut off. */
export function splitAnswer(content: string): Part[] {
  const parts: Part[] = [];
  let lines: string[] = [], inside: "text" | "ui" | "code" = "text";
  const push = (closed = true) => {
    const body = lines.join("\n");
    if (inside === "ui") parts.push({ kind: "ui", code: body, closed });
    else if (body.trim()) parts.push({ kind: "text", text: body });
    lines = [];
  };
  for (const line of content.split("\n")) {
    const opens = inside === "text" ? /^[ \t]*```[ \t]*([\w.+-]*)[ \t]*$/.exec(line) : null;
    if (opens && (opens[1] === FENCE || opens[1] === "openui")) { push(); inside = "ui"; continue; }
    if (opens) inside = "code"; // Code of another kind stays text, whatever it contains.
    else if (inside !== "text" && /^[ \t]*`{3,}[ \t]*$/.test(line)) {
      if (inside === "ui") { push(); inside = "text"; continue; }
      inside = "text";
    }
    lines.push(line);
  }
  push(false);
  return parts;
}
