import type { ChatEvent, ChatState } from "../shared/schema.js";
import type { Agent, Turn } from "./agent.js";
import type { NotifyEvent } from "./notify.js";
import { openPage, readPage, type Get, type Page } from "./pages.js";
import { Problem } from "./problem.js";
import { Reader } from "./reader.js";
import type { Requests } from "./requests.js";
import type { Store } from "./store.js";
import { keepTrace, Trace } from "./trace.js";
import type { Visitor, Visitors } from "./visitors.js";

const HISTORY = 20;
/** Several people can share one address, so it gets more room than one visitor. */
const PER_ADDRESS = 5;
/** Pages opened for one visitor a day, so nobody uses this server to call on others. */
export const PAGES_A_DAY = 10;
const KEEP_PAGE_MS = 15 * 60_000;

/** Conversations: who may write, what is kept, and the stream of an answer. */
export class Chat {
  private busy = new Set<string>();
  /** Lately read pages, so that a second question about one does not open it again. */
  private pages = new Map<string, { page: Page; until: number }>();
  constructor(private store: Store, private visitors: Visitors, private agent: Agent, private requests: Requests, private notify: (event: NotifyEvent) => void = () => {}, private get: Get = openPage, private version = "") {}

  /** Turns away an address that is over its limit before anything is stored for it. */
  async admit(address: string) {
    const { dailyMessagesPerVisitor: max } = await this.store.get("limits");
    if ((await this.visitors.counted(`address:${address}`)) >= max * PER_ADDRESS) throw new Problem(429, "message_limit");
  }

  /** Everything that can be refused is refused here, before the answer starts. */
  async start(visitor: Visitor & { /** Whether this visitor could sign in here. */ more?: boolean }, address: string, text: string, conversationId: string | null) {
    const db = this.store.db;
    if (this.busy.has(visitor.id)) throw new Problem(409, "answer_running");
    this.busy.add(visitor.id);
    try {
      if (conversationId) {
        const [mine] = await db.query("SELECT rank FROM conversations WHERE id = $1 AND visitor_id = $2", [conversationId, visitor.id]);
        if (!mine) throw new Problem(404, "not_found");
        // Earlier answers may hold things this visitor may no longer see.
        if (mine.rank > visitor.rank) throw new Problem(409, "conversation_closed");
      }
      const { dailyMessagesPerVisitor: max } = await this.store.get("limits");
      await this.visitors.count([[`visitor:${visitor.id}`, max], [`address:${address}`, max * PER_ADDRESS]]);
      const id = conversationId ?? (await db.query(
        "INSERT INTO conversations (visitor_id, visitor_label, rank) VALUES ($1, $2, $3) RETURNING id::text", [visitor.id, visitor.label, visitor.rank]))[0]!.id as string;
      const question = await db.tx(async (q) => {
        // Counts as activity at once, so retention cannot delete it while the answer is written.
        await q.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [id]);
        return (await q.query("INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'visitor', $2) RETURNING id::text", [id, text]))[0]!.id as string;
      });
      if (!conversationId) this.notify({ kind: "conversation", ref: id, rank: visitor.rank, label: visitor.label, text });
      return { id, run: (signal: AbortSignal) => this.run(id, question, visitor, address, signal) };
    } catch (e) {
      this.busy.delete(visitor.id);
      throw e;
    }
  }

  private async *run(id: string, question: string, visitor: Visitor & { more?: boolean }, address: string, signal: AbortSignal): AsyncGenerator<ChatEvent> {
    const db = this.store.db;
    let said = "";
    let end: { model: string; tokens: number; facts: string[] } | null = null;
    const trace = new Trace();
    let outcome: "ok" | "limit" | "stopped" | "error" = "stopped";
    try {
      yield { type: "start", conversation: id };
      const history = (await db.query<Turn>("SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2", [id, HISTORY])).reverse();
      while (history[0]?.role === "assistant") history.shift();
      const reader = new Reader(this.store, visitor.rank);
      for await (const event of this.agent.answer(history, reader, signal, { more: !!visitor.more && (await reader.hasMore()), sent: await this.requests.sent(id), open: (url) => this.open(url, visitor, address, signal), trace })) {
        if (event.type === "end") {
          outcome = "ok";
          end = { model: event.model, tokens: event.tokens, facts: event.facts.map((f) => f.id) };
          yield { type: "facts", facts: event.facts };
          yield { type: "done" };
        } else {
          if (event.type === "text") { said += event.text; trace.spoke(); }
          else if (event.type === "redo") { said = ""; trace.startedOver(); }
          yield event.type === "request" && !event.draft.email && visitor.email ? { ...event, draft: { ...event.draft, email: visitor.email } } : event;
        }
      }
    } catch (e) {
      if (!signal.aborted) {
        outcome = e instanceof Problem && e.code === "token_limit" ? "limit" : "error";
        if (!(e instanceof Problem)) console.error(e);
        yield { type: "error", error: e instanceof Problem ? e.code : "answer_failed" };
      }
    } finally {
      this.busy.delete(visitor.id);
      // Also keep an answer that broke off, so the record shows what was really said.
      if (said) {
        // The owner may have deleted the conversation meanwhile; then nothing is kept.
        await db.query(`INSERT INTO messages (conversation_id, role, content, facts, model, tokens)
          SELECT id, 'assistant', $2::text, $3::bigint[], $4::text, $5::int FROM conversations WHERE id = $1`,
          [id, said, (end?.facts ?? []).map((f) => f.slice(1)), end?.model ?? null, end?.tokens ?? 0]);
      }
      // Notes about an answer are no reason to lose it.
      try { await keepTrace(db, question, trace, outcome, this.version); } catch (e) { console.error("Could not keep how an answer came about:", (e as Error).message); }
      await db.query("UPDATE conversations SET updated_at = now(), rank = greatest(rank, $2) WHERE id = $1", [id, visitor.rank]);
    }
  }

  private async open(url: URL, visitor: Visitor, address: string, signal: AbortSignal): Promise<Page> {
    const now = Date.now(), kept = this.pages.get(url.href);
    if (kept && kept.until > now) return kept.page;
    try { await this.visitors.count([[`pages:${visitor.id}`, PAGES_A_DAY], [`pages-address:${address}`, PAGES_A_DAY * PER_ADDRESS]]); } catch { return { ok: false, why: "failed" }; }
    const page = await readPage(url, this.get, signal);
    for (const [key, { until }] of this.pages) if (until <= now || this.pages.size > 50) this.pages.delete(key);
    if (page.ok) this.pages.set(url.href, { page, until: now + KEEP_PAGE_MS });
    return page;
  }

  /** The visitor's latest conversation, so a reload does not lose it. */
  async latest(visitor: Visitor): Promise<ChatState | null> {
    const db = this.store.db;
    const [row] = await db.query("SELECT id::text FROM conversations WHERE visitor_id = $1 AND rank <= $2 ORDER BY updated_at DESC LIMIT 1", [visitor.id, visitor.rank]);
    if (!row) return null;
    const messages = await db.query("SELECT role, content, facts::text[] FROM messages WHERE conversation_id = $1 ORDER BY id", [row.id]);
    const known = new Map((await new Reader(this.store, visitor.rank).byIds(messages.flatMap((m) => m.facts.map((f: string) => `f${f}`)))).map((f) => [f.id, f]));
    return {
      id: row.id, requests: await this.requests.sent(row.id),
      messages: messages.map((m) => ({ role: m.role, content: m.content, facts: m.facts.flatMap((f: string) => known.get(`f${f}`) ?? []) })),
    };
  }
}
