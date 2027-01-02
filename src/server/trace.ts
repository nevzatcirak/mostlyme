import type { Answered, TraceRole } from "../shared/schema.js";
import type { Queryable } from "./db.js";
import { Problem } from "./problem.js";

export type Step = { kind: TraceRole; name: string; ms: number; tokens: number | null; facts: string[]; error: string | null };

/**
 * How one answer came about: which model or tool ran, for how long and what it cost.
 * It holds ids, names and numbers only. What was asked, searched for or found stays out, so that
 * nothing can be read here that is not in the conversation already.
 */
export class Trace {
  readonly steps: Step[] = [];
  private readonly from = performance.now();
  /** When the words began that stayed. */
  firstMs: number | null = null;

  /** Call what comes back when the step is over. */
  begin(kind: TraceRole, name: string) {
    const from = performance.now();
    return ({ tokens = null, facts = [], error }: { tokens?: number | null; facts?: string[]; error?: unknown } = {}) => {
      this.steps.push({ kind, name, ms: Math.round(performance.now() - from), tokens, facts, error: error === undefined ? null : codeOf(error) });
    };
  }
  /** Measures a tool. What it returns is only looked through for the ids of facts. */
  tool<I>(name: string, run: (input: I) => Promise<string>) {
    return async (input: I) => {
      const end = this.begin("tool", name);
      try {
        const said = await run(input);
        end({ facts: factIds(said) });
        return said;
      } catch (error) { end({ error }); throw error; }
    };
  }
  spoke() { this.firstMs ??= this.ms; }
  startedOver() { this.firstMs = null; }
  get ms() { return Math.round(performance.now() - this.from); }
}

/** Quotes inside texts are escaped, so a document cannot smuggle in an id. */
export const factIds = (json: string) => [...new Set([...json.matchAll(/"id":"(f\d+)"/g)].map((m) => m[1]!))];

/** A code of ours or nothing more than that it failed. The message of a provider can repeat what was sent. */
const codeOf = (e: unknown) => (e instanceof Problem ? e.code : "failed");

/** Kept with the question, because a failed answer leaves nothing else behind. */
export async function keepTrace(q: Queryable, question: string, trace: Trace, outcome: Answered["outcome"], version: string) {
  await q.query(
    `WITH t AS (INSERT INTO traces (message_id, version, outcome, duration_ms, first_ms)
       SELECT id, $2, $3, $4::int, $5::int FROM messages WHERE id = $1 RETURNING id)
     INSERT INTO trace_steps (trace_id, seq, kind, name, duration_ms, tokens, fact_ids, error)
     SELECT t.id, s.seq, s.kind, s.name, s.ms, s.tokens, s.facts, s.error
     FROM t, jsonb_to_recordset($6::jsonb) AS s(seq int, kind text, name text, ms int, tokens int, facts bigint[], error text)`,
    [question, version, outcome, trace.ms, trace.firstMs, JSON.stringify(trace.steps.map((s, seq) => ({ ...s, seq, facts: s.facts.map((f) => Number(f.slice(1))) })))]);
}

/** By the id of the question. */
export async function readTraces(q: Queryable, conversation: string): Promise<Map<string, Answered>> {
  const rows = await q.query(
    `SELECT t.message_id::text, t.version, t.outcome, t.duration_ms, t.first_ms,
       coalesce((SELECT jsonb_agg(jsonb_build_object('kind', s.kind, 'name', s.name, 'ms', s.duration_ms, 'tokens', s.tokens, 'facts', cardinality(s.fact_ids), 'error', s.error) ORDER BY s.seq)
         FROM trace_steps s WHERE s.trace_id = t.id), '[]') AS steps
     FROM traces t JOIN messages m ON m.id = t.message_id WHERE m.conversation_id = $1`, [conversation]);
  return new Map(rows.map((r) => [r.message_id, { version: r.version, outcome: r.outcome, ms: r.duration_ms, firstMs: r.first_ms, steps: r.steps }]));
}
