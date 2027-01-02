import { REQUESTS_PAGE, type RequestAnswer, type RequestInput, type SentRequest, type VisitorRequest } from "../shared/schema.js";
import { calendarEntry, replyMail, type Reply } from "./invite.js";
import type { Notifier } from "./notify.js";
import type { Queryable } from "./db.js";
import { Problem } from "./problem.js";
import type { Store } from "./store.js";
import type { Visitor, Visitors } from "./visitors.js";

/** Enough to correct a mistake, not enough to fill the owner's inbox. */
const PER_VISITOR = 3;
const PER_ADDRESS = 9;

/** What visitors ask the owner for: a meeting, or that a message is passed on. A visitor sends it, never the model. */
export class Requests {
  constructor(private store: Store, private visitors: Visitors, private mailer: Pick<Notifier, "notify" | "mail" | "mailbox">) {}

  async create(visitor: Visitor, address: string, input: RequestInput) {
    const db = this.store.db;
    const [mine] = await db.query("SELECT rank FROM conversations WHERE id = $1 AND visitor_id = $2", [input.conversation, visitor.id]);
    if (!mine) throw new Problem(404, "not_found");
    if (mine.rank > visitor.rank) throw new Problem(409, "conversation_closed");
    await this.visitors.count([[`requests:${visitor.id}`, PER_VISITOR], [`requests-address:${address}`, PER_ADDRESS]], "request_limit");
    const [row] = await db.query(
      `INSERT INTO requests (conversation_id, kind, name, email, preferred_time, message, locale) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::text`,
      [input.conversation, input.kind, input.name, input.email, input.time, input.message, input.locale]);
    this.mailer.notify({ kind: "request", ref: row!.id, rank: visitor.rank, label: input.name, text: input.message, details: { kind: input.kind, email: input.email, time: input.time } });
    return this.sent(input.conversation);
  }

  /** What the visitor of this conversation has sent, and what became of it. */
  async sent(conversation: string): Promise<SentRequest[]> {
    const rows = await this.store.db.query("SELECT id::text, kind, preferred_time, status, reply, meeting FROM requests WHERE conversation_id = $1 ORDER BY requests.id", [conversation]);
    return rows.map((r) => ({ id: r.id, kind: r.kind, time: r.preferred_time, status: r.status, reply: r.reply, meeting: r.meeting }));
  }

  // ---- The owner ----

  async list(open = false, id: string | null = null): Promise<VisitorRequest[]> {
    const rows = await this.store.db.query(
      `SELECT r.id::text, r.conversation_id::text, r.kind, r.name, r.email, r.preferred_time, r.message, r.status, r.reply, r.meeting, r.mail, r.created_at, r.seen_at, c.rank
       FROM requests r JOIN conversations c ON c.id = r.conversation_id WHERE (NOT $1 OR r.status = 'new') AND ($3::bigint IS NULL OR r.id = $3::bigint) ORDER BY (r.status = 'new') DESC, (r.status = 'new' AND r.seen_at IS NULL) DESC, r.id DESC LIMIT $2`, [open, REQUESTS_PAGE, id]);
    return rows.map((r) => ({
      id: r.id, conversation: r.conversation_id, kind: r.kind, name: r.name, email: r.email, time: r.preferred_time, message: r.message,
      status: r.status, reply: r.reply, meeting: r.meeting, mail: r.mail, at: new Date(r.created_at).toISOString(), read: !!r.seen_at, access: ({ 1: "public", 2: "known", 3: "invited" } as const)[r.rank as 1 | 2 | 3],
    }));
  }
  async unread() {
    const [row] = await this.store.db.query("SELECT count(*)::int AS n FROM requests WHERE status = 'new' AND seen_at IS NULL");
    return row!.n as number;
  }
  async seen(id: string) {
    const found = await this.store.db.query("UPDATE requests SET seen_at = coalesce(seen_at, now()) WHERE id = $1 RETURNING 1", [id]);
    if (!found.length) throw new Problem(404, "not_found");
  }
  /** Settled some other way, or nothing to answer. No mail goes out. An answer that was given stays as it is, and then this is false. */
  async close(id: string, by: string): Promise<boolean> {
    return this.store.db.tx(async (q) => {
      const [found] = await q.query("SELECT status FROM requests WHERE id = $1 FOR UPDATE", [id]);
      if (!found) throw new Problem(404, "not_found");
      if (found.status !== "new") return false;
      await q.query("UPDATE requests SET status = 'done', seen_at = coalesce(seen_at, now()), answered_at = now() WHERE id = $1", [id]);
      await this.store.audit(by, "request.closed", {}, q);
      return true;
    });
  }
  /** Removes the request with its name, address and text. The conversation it came from stays. */
  async remove(id: string, by: string) {
    await this.store.db.tx(async (q) => {
      const gone = await q.query("DELETE FROM requests WHERE id = $1 RETURNING 1", [id]);
      if (!gone.length) throw new Problem(404, "not_found");
      await q.query("DELETE FROM notify_events WHERE kind = 'request' AND ref = $1", [id]);
      await this.store.audit(by, "request.deleted", {}, q);
    });
  }
  /** Keeps the owner's answer and mails it to the visitor. A mail that fails does not undo the answer; giving it again sends it again. `check` runs while the request is held, and stops everything when it throws. */
  async answer(id: string, answer: RequestAnswer, by: string, check?: (q: Queryable) => Promise<void>): Promise<VisitorRequest["mail"]> {
    const { store } = this;
    const row = await store.db.tx(async (q) => {
      const [found] = await q.query("SELECT kind, name, email, locale FROM requests WHERE id = $1 FOR UPDATE", [id]);
      if (!found) throw new Problem(404, "not_found");
      if (answer.meeting && (found.kind !== "meeting" || answer.status !== "accepted")) throw new Problem(400, "invalid_input");
      await check?.(q);
      await q.query("UPDATE requests SET status = $2, reply = $3, meeting = $4::jsonb, mail = 'none', answered_at = now(), seen_at = coalesce(seen_at, now()) WHERE id = $1",
        [id, answer.status, answer.reply, answer.meeting && JSON.stringify(answer.meeting)]);
      await store.audit(by, "request.answered", { status: answer.status }, q);
      return found;
    });
    const mail = await this.send({ id, kind: row.kind, name: row.name, email: row.email, locale: row.locale, answer });
    await store.db.query("UPDATE requests SET mail = $2 WHERE id = $1", [id, mail]);
    return mail;
  }

  private async send(r: Omit<Reply, "person" | "assistant">): Promise<VisitorRequest["mail"]> {
    const box = await this.mailer.mailbox();
    if (!box) return "off";
    const { name, person } = await this.store.get("assistant");
    const [owner] = person ? [] : await this.store.db.query("SELECT name FROM entities WHERE is_owner AND status = 'approved'");
    const reply: Reply = { ...r, assistant: name, person: person || (owner?.name as string | undefined) || name };
    const calendar = calendarEntry(reply, box.from, box.from.split("@")[1]!);
    try {
      await this.mailer.mail(r.email, { ...replyMail(reply), calendar });
    } catch (e) {
      console.error(`An answer could not be mailed (${e instanceof Problem ? e.code : "notify_failed"}).`);
      return "failed";
    }
    // The owner's own calendar gets the entry too. The visitor never sees that address.
    if (calendar && box.own) await this.mailer.mail(box.own, { ...replyMail(reply), calendar }).catch(() => console.error("The owner's copy of a meeting could not be mailed."));
    return "sent";
  }
}
