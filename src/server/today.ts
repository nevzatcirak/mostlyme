import type { Chance, Odd, Today } from "../shared/schema.js";
import type { Queryable } from "./db.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";

const MAX_LINES = 20;
/** What is talked about is counted for this long. Only the topic and the number, never who or in which conversation. */
export const TOPIC_DAYS = 400;
/** Conversations of somebody signed in with the owner's own account are tests, not visitors. */
const OTHERS = "NOT EXISTS (SELECT 1 FROM visitors v JOIN instance i ON i.owner_provider = v.provider AND i.owner_subject = v.subject WHERE v.id = c.visitor_id)";

export type Noted = { topics: string[]; open: string[]; chance: Chance | null; odd: Odd | null };

/** Keeps what the model noted about one conversation. Called again when the conversation went on, so it replaces what was there. */
export async function keepNotes(q: Queryable, id: string, { topics, open, chance, odd }: Noted) {
  const [c] = await q.query(`SELECT topics, started_at::date::text AS day, ${OTHERS} AS counts FROM conversations c WHERE id = $1 FOR UPDATE`, [id]);
  if (!c) return;
  const mine: Noted = c.counts ? { topics, open, chance, odd } : { topics: [], open: [], chance: null, odd: null };
  await q.query("UPDATE topic_days SET count = count - 1 WHERE day = $1 AND topic = ANY($2::text[])", [c.day, c.topics]);
  for (const topic of mine.topics) await q.query("INSERT INTO topic_days (day, topic, count) VALUES ($1, $2, 1) ON CONFLICT (day, topic) DO UPDATE SET count = topic_days.count + 1", [c.day, topic]);
  await q.query("DELETE FROM topic_days WHERE count <= 0 OR day < current_date - $1::int", [TOPIC_DAYS]);
  await q.query("UPDATE conversations SET topics = $2, chance = $3::jsonb, odd = $4 WHERE id = $1", [id, mine.topics, mine.chance && JSON.stringify(mine.chance), mine.odd]);
  // What the owner already dealt with stays dealt with.
  await q.query("DELETE FROM gaps WHERE conversation_id = $1 AND NOT done", [id]);
  for (const question of mine.open) await q.query("INSERT INTO gaps (conversation_id, question) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM gaps WHERE conversation_id = $1 AND lower(question) = lower($2))", [id, question]);
}

/** What happened lately and what the owner could do about it. Reads what was noted, no model runs here. */
export class TodayPage {
  constructor(private store: Store) {}

  async read(days: number): Promise<Today> {
    const db = this.store.db;
    const since = "now() - make_interval(days => $1)";
    const [[n], topics, gaps, notes, [pace], [requests]] = await Promise.all([
      db.query(`SELECT count(*) FILTER (WHERE c.started_at >= ${since})::int AS now, count(*) FILTER (WHERE c.started_at < ${since})::int AS before,
                  count(*) FILTER (WHERE c.started_at >= ${since} AND c.rank > 1)::int AS known, count(*) FILTER (WHERE c.summary_upto = 0 AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role = 'assistant'))::int AS waiting
                FROM conversations c WHERE c.started_at >= now() - make_interval(days => 2 * $1) AND ${OTHERS}`, [days]),
      db.query(`SELECT topic AS name, sum(count) FILTER (WHERE day > current_date - $1::int)::int AS count, coalesce(sum(count) FILTER (WHERE day <= current_date - $1::int), 0)::int AS before
                FROM topic_days WHERE day > current_date - 2 * $1::int GROUP BY topic HAVING sum(count) FILTER (WHERE day > current_date - $1::int) > 0 ORDER BY 2 DESC, 3, 1 LIMIT 8`, [days]),
      // Asked by several people, it is one line with the newest wording.
      db.query(`SELECT (array_agg(g.id ORDER BY g.id DESC))[1]::text AS id, (array_agg(g.question ORDER BY g.id DESC))[1] AS question, (array_agg(c.id ORDER BY g.id DESC))[1]::text AS conversation,
                  count(*)::int AS count, max(c.updated_at) AS at FROM gaps g JOIN conversations c ON c.id = g.conversation_id
                WHERE NOT g.done AND c.updated_at >= ${since} GROUP BY lower(g.question) ORDER BY 4 DESC, 5 DESC LIMIT ${MAX_LINES}`, [days]),
      db.query(`SELECT c.id::text AS conversation, c.visitor_label AS who, c.chance, c.odd, c.updated_at FROM conversations c
                WHERE (c.chance IS NOT NULL OR c.odd IS NOT NULL) AND (c.noted_at IS NULL OR c.noted_at < c.updated_at) AND c.updated_at >= ${since} ORDER BY c.updated_at DESC LIMIT ${2 * MAX_LINES}`, [days]),
      db.query(`SELECT count(*) FILTER (WHERE c.started_at >= now() - interval '1 day')::int AS day, count(*) FILTER (WHERE c.started_at < now() - interval '1 day')::float8 / 14 AS usual
                FROM conversations c WHERE c.started_at >= now() - interval '15 days' AND ${OTHERS}`),
      db.query("SELECT count(*)::int AS open FROM requests WHERE status = 'new'"),
    ]);
    const line = (r: Record<string, any>) => ({ conversation: r.conversation as string, who: (r.who as string | null) ?? null, at: new Date(r.updated_at).toISOString() });
    return {
      days, conversations: { now: n!.now, before: n!.before }, known: n!.known, waiting: n!.waiting, requests: requests!.open,
      topics: topics as Today["topics"],
      gaps: gaps.map((g) => ({ id: g.id, question: g.question, conversation: g.conversation, count: g.count, at: new Date(g.at).toISOString() })),
      chances: notes.filter((r) => r.chance).map((r) => ({ ...line(r), ...(r.chance as Chance) })),
      odd: notes.filter((r) => r.odd).map((r) => ({ ...line(r), kind: r.odd as Odd })),
      // Three times the usual, and enough of them to mean something.
      rush: pace!.day >= 8 && pace!.day > 3 * pace!.usual ? { now: pace!.day, usual: Math.round(pace!.usual) } : null,
    };
  }

  /** Answered or not worth an answer. The same question from others is done with it. */
  async finishGap(id: string) {
    const rows = await this.store.db.query("UPDATE gaps SET done = true WHERE lower(question) = (SELECT lower(question) FROM gaps WHERE id = $1) RETURNING 1", [id]);
    if (!rows.length) throw new Problem(404, "not_found");
  }
  /** The chance or oddity of a conversation was looked at. It comes back only when the conversation goes on. */
  async finishNote(conversation: string) {
    const rows = await this.store.db.query("UPDATE conversations SET noted_at = now() WHERE id = $1 RETURNING 1", [conversation]);
    if (!rows.length) throw new Problem(404, "not_found");
  }
}
