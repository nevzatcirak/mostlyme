import nodemailer, { type SendMailOptions } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import {
  ADDRESS, defaultNotifications, Notifications, PRIVATE_CHAT, type TelegramChat, type Delivery, type NotificationsState, type NotificationsUpdate, type NotifyChannel, NOTIFY_CHANNELS,
} from "../shared/notifications.js";
import type { Queryable } from "./db.js";
import { Problem } from "./problem.js";
import type { Actor, Store } from "./store.js";

/**
 * What the owner may be told about. Add a kind here, give it a line in `lines` below, and call `notify`.
 * `ref` identifies the thing that happened, so the same event is never queued twice.
 */
export type NotifyEvent = {
  kind: "conversation" | "request"; ref: string;
  /** 1 anonymous, 2 signed in, 3 invited. */
  rank: 1 | 2 | 3; label: string | null; text: string;
  /** Only for a request. */
  details?: { kind: "meeting" | "message"; email: string; time: string };
};
type Stored = { kind: NotifyEvent["kind"]; ref: string; payload: Pick<NotifyEvent, "rank" | "label" | "text" | "details">; at: Date };

/** A new conversation is sent at once up to this many times an hour for each channel. The rest is sent as one message. */
export const BURST_AFTER = 5;
/** Somebody is waiting for an answer to a request, so more of them are sent one by one. */
export const REQUEST_BURST_AFTER = 20;
export const DIGEST_MAX = 20;
export const QUESTION_LENGTH = 200;
/** Pauses before the second, third and fourth try. After the fourth failure the message is given up. */
export const RETRY_AFTER_MS = [30_000, 5 * 60_000, 30 * 60_000];
const HOUR = 3_600_000;
const LEASE_MS = 5 * 60_000;
/** Telegram allows 4096 characters. A digest stops adding lines before that. */
const TELEGRAM_BUDGET = 3800;
const EVENT_DAYS = 7;
const OUTBOX_DAYS = 30;
const SMTP_SECRET = "notify.smtp";
const TELEGRAM_SECRET = "notify.telegram";

export type Mailer = (options: SMTPTransport.Options) => { sendMail(message: SendMailOptions): Promise<unknown> };
export type NotifierDeps = {
  mailer: Mailer; now: () => Date;
  /** Send right after queueing. Off in tests that step the clock by hand. */
  eager: boolean;
};
type Config = Notifications;
type Message = { subject: string; text: string };
/** What is needed to talk with the owner in their own chat. */
export type Bot = { token: string; chat: string; zone: string; locale: "en" | "tr" };

/** Codes that no retry can fix. The rest are tried again after a pause. */
const PERMANENT = new Set(["notify_email_incomplete", "notify_telegram_incomplete", "notify_password_missing", "notify_token_missing", "notify_token_rejected", "notify_smtp_tls"]);

export class Notifier {
  private deps: NotifierDeps;
  private busy = new Set<Promise<unknown>>();
  private timer: NodeJS.Timeout | undefined;
  private draining: Promise<void> | undefined;

  constructor(private store: Store, /** Where the owner reads conversations. */ private dashboard: string, private http: typeof fetch, deps: Partial<NotifierDeps> = {}) {
    this.deps = { mailer: (o) => nodemailer.createTransport(o), now: () => new Date(), eager: true, ...deps };
  }

  // ---- The one entry point ----

  /** Never throws and never waits for a mail server. A failure here must not touch what the visitor sees. */
  notify(event: NotifyEvent): void {
    const work = this.enqueue(event).catch(() => console.error("Notifications: an event could not be queued."));
    this.busy.add(work);
    void work.finally(() => this.busy.delete(work));
  }
  /** Resolves when everything started so far has been queued. For tests and for shutting down. */
  async idle() { while (this.busy.size) await Promise.all([...this.busy]); await this.draining; }

  private async enqueue(event: NotifyEvent) {
    const config = await this.store.get("notifications");
    const channels = enabled(config);
    if (!channels.length) return;
    const request = event.kind === "request";
    if (!request && config.who === "known" && event.rank < 2) return;
    const now = this.deps.now();
    // A request is not news for tomorrow morning.
    const digest = config.when === "digest" && !request;
    await this.store.db.tx(async (q) => {
      // One queue writer at a time, so the hourly limit is counted without a gap.
      await q.query("SELECT pg_advisory_xact_lock(hashtext('notify.queue'))");
      // Holds off a delete until the copy exists and can be deleted with it. No copy of what is already gone.
      const source = request ? "SELECT 1 FROM requests WHERE id = $1::bigint FOR KEY SHARE" : "SELECT 1 FROM conversations WHERE id = $1::uuid FOR KEY SHARE";
      if (!(await q.query(source, [event.ref])).length) return;
      const [row] = await q.query(
        `INSERT INTO notify_events (kind, ref, payload, state, created_at) VALUES ($1, $2, $3::jsonb, $4, $5)
         ON CONFLICT (kind, ref) DO NOTHING RETURNING id::text`,
        [event.kind, event.ref, JSON.stringify({ rank: event.rank, label: event.label, text: event.text.slice(0, 2000), ...(event.details && { details: event.details }) }), digest ? "waiting" : "queued", now]);
      if (!row || digest) return;
      for (const channel of channels) await this.place(q, channel, row.id, now, request ? REQUEST_BURST_AFTER : BURST_AFTER);
    });
    if (this.deps.eager && !digest) this.kick();
  }

  private async place(q: Queryable, channel: NotifyChannel, id: string, now: Date, limit: number) {
    const recent = await q.query("SELECT created_at FROM notify_outbox WHERE channel = $1 AND kind = 'event' AND created_at > $2 ORDER BY created_at", [channel, new Date(+now - HOUR)]);
    if (recent.length < limit) {
      await q.query("INSERT INTO notify_outbox (channel, kind, event_ids, dedupe_key, run_after, created_at) VALUES ($1, 'event', $2::bigint[], $3, $4, $4) ON CONFLICT DO NOTHING", [channel, [id], `event:${id}`, now]);
      return;
    }
    // Too many for one hour: the rest waits in a single message that goes out when the hour has room again.
    const [burst] = await q.query(
      `UPDATE notify_outbox SET event_ids = event_ids || $2::bigint
       WHERE id = (SELECT id FROM notify_outbox WHERE channel = $1 AND kind = 'burst' AND state = 'pending' ORDER BY id DESC LIMIT 1) AND state = 'pending' RETURNING id`, [channel, id]);
    if (!burst) {
      const when = new Date(+new Date(recent[0]!.created_at) + HOUR);
      await q.query("INSERT INTO notify_outbox (channel, kind, event_ids, dedupe_key, run_after, created_at) VALUES ($1, 'burst', $2::bigint[], $3, $4, $5) ON CONFLICT DO NOTHING", [channel, [id], `burst:${id}`, when, now]);
    }
  }

  // ---- Running ----

  start(every = 30_000) {
    this.timer ??= setInterval(() => void this.tick().catch(() => console.error("Notifications: a round failed.")), every).unref();
    void this.tick().catch(() => console.error("Notifications: a round failed."));
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }
  private kick() { setTimeout(() => void this.drain().catch(() => {}), 0).unref(); }

  /** Everything that depends on the clock: stuck messages, the digest, cleaning up, and sending what is due. */
  async tick(now = this.deps.now()) {
    await this.store.db.query(
      "UPDATE notify_outbox SET state = 'failed', error = 'notify_interrupted', done_at = $1 WHERE state = 'sending' AND claimed_at < $2", [now, new Date(+now - LEASE_MS)]);
    await this.digestIfDue(now);
    await this.store.db.query("DELETE FROM notify_events WHERE created_at < $1", [new Date(+now - EVENT_DAYS * 86_400_000)]);
    await this.store.db.query("DELETE FROM notify_outbox WHERE state NOT IN ('pending', 'sending') AND created_at < $1", [new Date(+now - OUTBOX_DAYS * 86_400_000)]);
    await this.drain(now);
  }

  /** At or after the chosen hour in the owner's time zone, once for each local date. Nothing is sent for an empty day. */
  private async digestIfDue(now: Date) {
    const config = await this.store.get("notifications");
    if (config.when !== "digest") return;
    const local = localTime(now, config.timeZone);
    if (local.hour < config.hour) return;
    const channels = enabled(config);
    await this.store.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext('notify.queue'))");
      // Only ever moves forward, also when the time zone changes. Claims the date, so a second round, a restart or a second process finds it taken.
      const claimed = await q.query(
        `INSERT INTO notify_state (key, value) VALUES ('digest_day', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value
         WHERE notify_state.value < excluded.value RETURNING value`, [local.date]);
      if (!claimed.length) return;
      const taken = await q.query("UPDATE notify_events SET state = 'digested' WHERE state = 'waiting' AND created_at <= $1 RETURNING id::text", [now]);
      const ids = taken.map((r) => r.id as string).sort((a, b) => Number(a) - Number(b));
      if (!ids.length) return;
      for (const channel of channels) {
        await q.query("INSERT INTO notify_outbox (channel, kind, event_ids, dedupe_key, run_after, created_at) VALUES ($1, 'digest', $2::bigint[], $3, $4, $4) ON CONFLICT DO NOTHING", [channel, ids, `digest:${local.date}`, now]);
      }
    });
  }

  drain(now = this.deps.now()): Promise<void> {
    const mine: Promise<void> = (this.draining ?? Promise.resolve()).catch(() => {}).then(() => this.drainNow(now)).finally(() => { if (this.draining === mine) this.draining = undefined; });
    return (this.draining = mine);
  }
  private async drainNow(from: Date) {
    for (let n = 0; n < 50; n++) {
      const now = this.clock(from);
      const [row] = await this.store.db.query(
        `UPDATE notify_outbox SET state = 'sending', claimed_at = $1
         WHERE id = (SELECT id FROM notify_outbox WHERE state = 'pending' AND run_after <= $1 ORDER BY run_after, id LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING id::text, channel, kind, event_ids::text[] AS ids, attempts`, [now]);
      if (!row) return;
      await this.attempt(row.id, row.channel, row.kind, row.ids, row.attempts, now);
    }
  }

  /** Sending takes time, so each step reads the clock again. */
  private clock(from: Date) { return new Date(Math.max(+from, +this.deps.now())); }

  private async attempt(id: string, channel: NotifyChannel, kind: Delivery["kind"], ids: string[], attempts: number, from: Date) {
    const db = this.store.db;
    try {
      const snap = await this.snapshot();
      const events = await this.events(ids);
      if (!enabled(snap.config).includes(channel) || !events.length) {
        await db.query("UPDATE notify_outbox SET state = 'skipped', done_at = $2 WHERE id = $1", [id, this.clock(from)]);
        return;
      }
      const message = await this.compose(kind, events, snap.config, channel);
      const asked = kind === "event" && events[0]!.kind === "request" && channel === "telegram" && answers(snap.config) ? events[0]!.ref : null;
      const sent = await within(60_000, channel === "email" ? this.sendEmail(snap.config, snap.smtp, message).then(() => undefined)
        : this.sendTelegram(snap.config, snap.telegram, message.text, asked === null ? null : { inline_keyboard: [[{ text: text(language(snap.config, (await this.store.get("assistant")).locale)).handled, callback_data: `done:${asked}` }]] }));
      if (asked && snap.telegram) await this.remember({ token: snap.telegram, chat: snap.config.telegram.chatId }, sent, asked).catch(() => {});
      await db.query("UPDATE notify_outbox SET state = 'sent', attempts = $2, error = NULL, done_at = $3 WHERE id = $1", [id, attempts + 1, this.clock(from)]);
    } catch (e) {
      // Only a short code is kept. What the server said may carry anything, so it is dropped here.
      const code = e instanceof Problem ? e.code : "notify_failed";
      const tries = attempts + 1, now = this.clock(from);
      if (PERMANENT.has(code) || tries > RETRY_AFTER_MS.length) {
        await db.query("UPDATE notify_outbox SET state = 'failed', attempts = $2, error = $3, done_at = $4 WHERE id = $1", [id, tries, code, now]);
        console.error(`Notifications: gave up on a ${channel} message (${code}).`);
      } else {
        await db.query("UPDATE notify_outbox SET state = 'pending', attempts = $2, error = $3, run_after = $4 WHERE id = $1",
          [id, tries, code, new Date(+now + RETRY_AFTER_MS[tries - 1]!)]);
      }
    }
  }

  // ---- Settings and secrets ----

  /** One statement, so the address and the password read together belong together. */
  private async snapshot() {
    const [row] = await this.store.db.query(
      `SELECT (SELECT value FROM settings WHERE key = 'notifications') AS value,
              (SELECT sealed FROM secrets WHERE name = '${SMTP_SECRET}') AS smtp, (SELECT sealed FROM secrets WHERE name = '${TELEGRAM_SECRET}') AS telegram`);
    return {
      config: parse(row?.value),
      smtp: row?.smtp ? this.store.open(SMTP_SECRET, row.smtp) : null,
      telegram: row?.telegram ? this.store.open(TELEGRAM_SECRET, row.telegram) : null,
    };
  }

  async state(): Promise<NotificationsState> {
    const [config, names, rows] = await Promise.all([
      this.store.get("notifications"),
      this.store.db.query("SELECT name FROM secrets WHERE name IN ($1, $2)", [SMTP_SECRET, TELEGRAM_SECRET]),
      this.store.db.query(
        `SELECT id::text, channel, kind, state, attempts, created_at, run_after, error FROM notify_outbox WHERE state <> 'skipped' ORDER BY notify_outbox.id DESC LIMIT 10`),
    ]);
    const has = new Set(names.map((r) => r.name));
    return {
      config, smtpPassword: has.has(SMTP_SECRET), telegramToken: has.has(TELEGRAM_SECRET),
      recent: rows.map((r): Delivery => ({
        id: r.id, channel: r.channel, kind: r.kind, state: r.state, attempts: r.attempts, at: new Date(r.created_at).toISOString(),
        next: r.state === "pending" ? new Date(r.run_after).toISOString() : null, error: r.error,
      })),
    };
  }

  async save(input: NotificationsUpdate, actor: Actor) {
    const changed: string[] = [];
    await this.store.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["notify.config"]);
      const [row] = await q.query("SELECT value FROM settings WHERE key = 'notifications'");
      const before = parse(row?.value);
      const after = Notifications.parse({ ...before, ...(input.email && { email: input.email }), ...(input.telegram && { telegram: input.telegram }), ...input.schedule });
      const same = (a: Config["email"]) => a.host === before.email.host && a.port === before.email.port && a.user === before.email.user;
      // A saved password belongs to the server it was entered for. Never send it to another one.
      if (!same(after.email)) await this.store.setSecret(SMTP_SECRET, null, q);
      if (input.smtpPassword !== undefined) await this.store.setSecret(SMTP_SECRET, input.smtpPassword, q);
      if (input.telegramToken !== undefined) await this.store.setSecret(TELEGRAM_SECRET, input.telegramToken, q);
      const has = new Set((await q.query("SELECT name FROM secrets WHERE name IN ($1, $2)", [SMTP_SECRET, TELEGRAM_SECRET])).map((r) => r.name));
      if (after.email.enabled) complete("email", after, has.has(SMTP_SECRET));
      if (after.telegram.enabled) complete("telegram", after, has.has(TELEGRAM_SECRET));
      if (after.telegram.replies && !PRIVATE_CHAT.test(after.telegram.chatId)) throw new Problem(400, "notify_replies_private");
      // Another chat or bot counts its messages anew, so the old numbers would point at the wrong request.
      if (input.telegramToken !== undefined || after.telegram.chatId !== before.telegram.chatId) { await q.query("DELETE FROM telegram_messages"); await q.query("DELETE FROM telegram_drafts"); }
      await q.query(
        `INSERT INTO settings (key, value) VALUES ('notifications', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [JSON.stringify(after)]);
      for (const part of ["email", "telegram"] as const) if (JSON.stringify(before[part]) !== JSON.stringify(after[part])) changed.push(part);
      if (input.schedule) changed.push("schedule");
      await this.store.audit(actor.label, "notifications.updated", {
        parts: changed.join(", "), addressChanged: !same(after.email),
        smtpPassword: input.smtpPassword === undefined ? "unchanged" : input.smtpPassword === null ? "removed" : "replaced",
        telegramToken: input.telegramToken === undefined ? "unchanged" : input.telegramToken === null ? "removed" : "replaced",
      }, q);
    });
  }

  /** Sends one message with the saved settings, whether or not the channel is switched on. Reports why it failed. */
  async test(channel: NotifyChannel, actor: Actor) {
    const snap = await this.snapshot();
    const { name } = await this.store.get("assistant");
    const lang = text(language(snap.config, (await this.store.get("assistant")).locale));
    const message = { subject: `${clean(name)}: ${lang.testSubject}`, text: lang.test(clean(name)) };
    try {
      if (channel === "email") await within(30_000, this.sendEmail(snap.config, snap.smtp, message));
      else await within(30_000, this.sendTelegram(snap.config, snap.telegram, message.text));
    } catch (e) {
      const code = e instanceof Problem ? e.code : "notify_failed";
      await this.store.audit(actor.label, "notifications.test_failed", { channel, error: code });
      throw e instanceof Problem ? e : new Problem(502, code);
    }
    await this.store.audit(actor.label, "notifications.tested", { channel });
  }

  /** Sends one mail to somebody else, now, with the owner's mail server. Only ever called for an answer the owner gave. */
  async mail(to: string, message: Message & { calendar?: string | null }) {
    const { config, smtp } = await this.snapshot();
    if (!ADDRESS.test(to)) throw new Problem(400, "invalid_input");
    await within(30_000, this.sendEmail({ ...config, email: { ...config.email, to } }, smtp, message));
  }
  /** The owner's bot, or null unless they answer requests from Telegram. */
  async bot(): Promise<Bot | null> {
    const { config, telegram } = await this.snapshot();
    return answers(config) && telegram ? { token: telegram, chat: config.telegram.chatId, zone: config.timeZone, locale: language(config, (await this.store.get("assistant")).locale) } : null;
  }
  /** Which request a message in Telegram is about, so that a reply to it is understood. */
  async remember(where: Pick<Bot, "token" | "chat">, message: unknown, request: string, draft?: string) {
    if (!Number.isSafeInteger(message)) return;
    await this.store.db.query(
      `INSERT INTO telegram_messages (chat, message_id, request_id, draft_id) SELECT $4, $1, id, $3 FROM requests WHERE id = $2
       ON CONFLICT (chat, message_id) DO UPDATE SET request_id = excluded.request_id, draft_id = excluded.draft_id`, [message, request, draft ?? null, place(where)]);
  }
  /** Who wrote to the bot lately, so the owner can pick themselves instead of looking for a number. */
  async chats(): Promise<TelegramChat[]> {
    const { config, telegram } = await this.snapshot();
    if (!telegram) throw new Problem(400, "notify_token_missing");
    if (answers(config)) return [];
    const updates = await botCall(this.http, telegram, "getUpdates", { timeout: 0, allowed_updates: ["message", "callback_query"] });
    const found = new Map<string, string>();
    for (const u of Array.isArray(updates) ? updates : []) {
      const c = u?.message?.chat;
      if (c?.type !== "private") continue;
      // The latest to write comes last.
      found.delete(String(c.id));
      found.set(String(c.id), shorten([c.first_name, c.last_name, c.username && `(@${c.username})`].filter(Boolean).join(" "), 80) || String(c.id));
    }
    return [...found].map(([id, name]) => ({ id, name })).reverse().slice(0, 10);
  }
  /** The address mail is sent from and the owner's own, or null when no mail server is set up. */
  async mailbox() {
    const { host, from, to } = (await this.store.get("notifications")).email;
    return host && from ? { from, own: to || null } : null;
  }

  // ---- Sending ----

  private async sendEmail(config: Config, password: string | null, message: Message & { calendar?: string | null }) {
    const c = config.email;
    if (!c.host || !c.from || !c.to) throw new Problem(400, "notify_email_incomplete");
    if (c.user && password === null) throw new Problem(400, "notify_password_missing");
    try {
      await this.deps.mailer(smtpOptions(c, password)).sendMail({
        from: c.from, to: c.to, envelope: { from: c.from, to: [c.to] },
        // Plain text only. Nothing from a visitor goes into a header.
        subject: message.subject, text: message.text,
        ...(message.calendar && { icalEvent: { method: "REQUEST", content: message.calendar } }),
      });
    } catch (e) {
      throw new Problem(502, smtpFailure(e));
    }
  }

  private async sendTelegram(config: Config, token: string | null, body: string, buttons: object | null = null): Promise<unknown> {
    if (!config.telegram.chatId) throw new Problem(400, "notify_telegram_incomplete");
    if (!token) throw new Problem(400, "notify_token_missing");
    // No parse mode: a visitor's text stays text.
    return (await botCall(this.http, token, "sendMessage", { chat_id: config.telegram.chatId, text: body, link_preview_options: { is_disabled: true }, ...(buttons && { reply_markup: buttons }) }))?.message_id;
  }

  // ---- Wording ----

  private async events(ids: string[]): Promise<Stored[]> {
    const rows = await this.store.db.query("SELECT kind, ref, payload, created_at FROM notify_events WHERE id = ANY($1::bigint[]) ORDER BY id", [ids]);
    return rows.map((r) => ({ kind: r.kind, ref: r.ref, payload: r.payload, at: new Date(r.created_at) }));
  }

  private async compose(kind: Delivery["kind"], events: Stored[], config: Config, channel: NotifyChannel): Promise<Message> {
    const { name, locale: own } = await this.store.get("assistant"), locale = language(config, own);
    const t = text(locale), who = clean(name), zone = config.timeZone;
    const stamp = (d: Date, long: boolean) => new Intl.DateTimeFormat(locale, { timeZone: zone, ...(long ? { dateStyle: "medium", timeStyle: "short" } : { timeStyle: "short" }) }).format(d);
    const only = kind === "event" ? events[0]! : null;
    const link = `${t.dashboard} ${this.dashboard}${only?.kind === "request" ? "#requests" : `#conversations${only ? `/${only.ref}` : ""}`}`;
    // Conversations deleted in the meantime are left out, also from the count.
    const total = events.length;
    if (kind === "event") {
      const e = events[0]!;
      if (e.kind === "request") {
        const d = e.payload.details, lines = [`${t.fromLabel}: ${shorten(e.payload.label ?? "")}`, `${t.contactLabel}: ${shorten(d?.email ?? "")}`, ...(d?.time ? [`${t.timeLabel}: ${shorten(d.time)}`] : []), `${t.messageLabel}: “${shorten(e.payload.text, 1000)}”`];
        return { subject: t.requestSubject(who, d?.kind === "meeting"), text: [t.request(who, d?.kind === "meeting"), "", ...lines, "", ...(channel === "telegram" && answers(config) ? [t.reply, ""] : []), link].join("\n") };
      }
      return { subject: t.newSubject(who), text: [t.new(who), "", ...details(t, e, `${stamp(e.at, true)} (${clean(zone)})`), "", link].join("\n") };
    }
    // A list. Telegram stops early enough to stay under its size limit, and says how many are left.
    const budget = channel === "telegram" ? TELEGRAM_BUDGET : Infinity;
    const head = kind === "digest"
      ? t.digest(total, new Intl.DateTimeFormat(locale, { timeZone: zone, dateStyle: "medium" }).format(events.at(-1)!.at))
      : t.burst(total, stamp(events[0]!.at, false));
    const out: string[] = [];
    let size = head.length + link.length + 200;
    for (const e of events.slice(0, DIGEST_MAX)) {
      const line = `• ${stamp(e.at, false)} · ${t.who(e.payload)}: “${shorten(e.payload.text)}”`;
      if (size + line.length > budget) break;
      out.push(line);
      size += line.length + 1;
    }
    const more = total - out.length;
    return {
      subject: kind === "digest" ? t.digestSubject(who, total) : t.burstSubject(who, total),
      text: [head, "", ...out, ...(more > 0 ? [t.more(more)] : []), "", link].join("\n"),
    };
  }
}

const details = (t: ReturnType<typeof text>, e: Stored, when: string) => [
  `${t.whoLabel}: ${t.who(e.payload)}`, `${t.whenLabel}: ${when}`, `${t.questionLabel}: “${shorten(e.payload.text)}”`,
];

// ---- Pure helpers, also used by the tests ----

const parse = (value: unknown): Config => {
  const parsed = Notifications.safeParse(value && { ...defaultNotifications, ...(value as object) });
  return parsed.success ? parsed.data : defaultNotifications;
};
export const enabled = (c: Config): NotifyChannel[] =>
  NOTIFY_CHANNELS.filter((ch) => (ch === "email" ? c.email.enabled && c.email.host && c.email.from && c.email.to : c.telegram.enabled && c.telegram.chatId));

/** Whether the owner answers requests from their own chat with the bot. */
const answers = (c: Config) => c.telegram.enabled && c.telegram.replies && PRIVATE_CHAT.test(c.telegram.chatId);
const language = (c: Config, own: "en" | "tr") => c.language ?? own;

/** Messages are numbered anew in each chat of each bot. */
export const place = ({ token, chat }: Pick<Bot, "token" | "chat">) => `${token.split(":")[0]}:${chat}`;

/** One call to Telegram. The token is part of the address, so no error from here is ever passed on as it is. */
export async function botCall(http: typeof fetch, token: string, method: string, body: object, signal = AbortSignal.timeout(15_000)): Promise<any> {
  let res: Response;
  try {
    res = await http(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal, body: JSON.stringify(body) });
  } catch {
    throw new Problem(502, "notify_unreachable");
  }
  const data = (await res.json().catch(() => null)) as any;
  if (res.ok) return data?.result;
  const said = String(data?.description ?? "").toLowerCase();
  if (res.status === 401 || res.status === 404) throw new Problem(502, "notify_token_rejected");
  if (res.status === 403) throw new Problem(502, "notify_chat_forbidden");
  if (res.status === 409) throw new Problem(502, "notify_bot_busy");
  if (res.status === 400 && said.includes("chat not found")) throw new Problem(502, "notify_chat_not_found");
  throw new Problem(502, "notify_telegram_failed");
}

function complete(channel: NotifyChannel, c: Config, secret: boolean) {
  if (channel === "email") {
    if (!c.email.host || !c.email.from || !c.email.to) throw new Problem(400, "notify_email_incomplete");
    if (c.email.user && !secret) throw new Problem(400, "notify_password_missing");
  } else {
    if (!c.telegram.chatId) throw new Problem(400, "notify_telegram_incomplete");
    if (!secret) throw new Problem(400, "notify_token_missing");
  }
}

/** Control characters and line breaks become spaces, so text from a visitor stays on one line and cannot start a header. */
export const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u00a0\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
export const shorten = (s: string, max = QUESTION_LENGTH) => {
  const one = [...clean(s)];
  return one.length > max ? `${one.slice(0, max - 1).join("").trimEnd()}…` : one.join("");
};

export const isLocalHost = (host: string) => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "::1";
};
/** Port 465 is TLS from the first byte. Anywhere else the server has to offer STARTTLS, or nothing is sent, not even the password. */
export function smtpOptions(c: Config["email"], password: string | null): SMTPTransport.Options {
  const local = isLocalHost(c.host), implicit = c.port === 465;
  return {
    host: c.host, port: c.port, secure: implicit, requireTLS: !local && !implicit, ignoreTLS: local && !implicit,
    ...(c.user && { auth: { user: c.user, pass: password ?? "" } }),
    tls: { minVersion: "TLSv1.2" },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    disableFileAccess: true, disableUrlAccess: true,
  };
}
function smtpFailure(e: unknown) {
  const code = (e as { code?: string } | null)?.code;
  if (code === "EAUTH") return "notify_smtp_auth";
  if (code === "ETLS" || code === "ESTARTTLS" || /STARTTLS/i.test(String((e as Error | null)?.message))) return "notify_smtp_tls";
  if (code === "EENVELOPE" || code === "EMESSAGE") return "notify_smtp_rejected";
  return "notify_smtp_unreachable";
}
const within = <T>(ms: number, work: Promise<T>) => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Problem(502, "notify_timeout")), ms); })]).finally(() => clearTimeout(timer));
};

/** The date and hour on the owner's wall clock. Daylight saving is the time zone's business, not ours. */
export function localTime(at: Date, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

// ---- The messages themselves, in the assistant's language ----

type Who = { rank: 1 | 2 | 3; label: string | null };
const TEXT = {
  en: {
    dashboard: "Dashboard:", whoLabel: "Who", whenLabel: "When", questionLabel: "First question",
    who: (w: Who) => (w.rank === 3 ? `Invited: ${clean(w.label ?? "")}` : w.rank === 2 ? `Signed in: ${clean(w.label ?? "")}` : "Anonymous visitor"),
    new: (n: string) => `${n} has a new conversation.`, newSubject: (n: string) => `${n}: new conversation`,
    digest: (k: number, day: string) => `Summary for ${day}: ${k === 1 ? "1 conversation" : `${k} conversations`}.`,
    digestSubject: (n: string, k: number) => `${n}: ${k === 1 ? "1 conversation" : `${k} conversations`} today`,
    burst: (k: number, since: string) => `Many conversations started within an hour, so they are collected here: ${k} since ${since}.`,
    burstSubject: (n: string, k: number) => `${n}: ${k} more conversations`,
    more: (k: number) => `…and ${k} more.`,
    fromLabel: "Name", contactLabel: "Email", timeLabel: "Suggested time", messageLabel: "Message",
    request: (n: string, meeting: boolean) => (meeting ? `Somebody asked ${n} for a meeting with you.` : `Somebody left you a message with ${n}.`),
    requestSubject: (n: string, meeting: boolean) => (meeting ? `${n}: meeting request` : `${n}: new message`),
    reply: "Reply to this message with what you want to say. I write it out and show it to you before it goes.", handled: "Mark as done",
    testSubject: "test", test: (n: string) => `This is a test from ${n}. If you can read this, notifications work.`,
  },
  tr: {
    dashboard: "Panel:", whoLabel: "Kim", whenLabel: "Ne zaman", questionLabel: "İlk soru",
    who: (w: Who) => (w.rank === 3 ? `Davetli: ${clean(w.label ?? "")}` : w.rank === 2 ? `Giriş yapmış: ${clean(w.label ?? "")}` : "Anonim ziyaretçi"),
    new: (n: string) => `${n} ile yeni bir konuşma başladı.`, newSubject: (n: string) => `${n}: yeni konuşma`,
    digest: (k: number, day: string) => `${day} özeti: ${k} konuşma.`,
    digestSubject: (n: string, k: number) => `${n}: bugün ${k} konuşma`,
    burst: (k: number, since: string) => `Bir saat içinde çok fazla konuşma başladı, o yüzden burada toplandı: ${since} saatinden beri ${k}.`,
    burstSubject: (n: string, k: number) => `${n}: ${k} konuşma daha`,
    more: (k: number) => `…ve ${k} tane daha.`,
    fromLabel: "Ad", contactLabel: "E-posta", timeLabel: "Önerilen zaman", messageLabel: "Mesaj",
    request: (n: string, meeting: boolean) => (meeting ? `${n} üzerinden seninle görüşmek isteyen biri var.` : `${n} sana bir mesaj iletiyor.`),
    requestSubject: (n: string, meeting: boolean) => (meeting ? `${n}: görüşme isteği` : `${n}: yeni mesaj`),
    reply: "Ne demek istediğini bu mesajı yanıtlayarak yaz. Ben cevabı yazıp göndermeden önce sana gösteririm.", handled: "Halledildi",
    testSubject: "deneme", test: (n: string) => `Bu, ${n} tarafından gönderilen bir deneme mesajı. Bunu okuyabiliyorsan bildirimler çalışıyor.`,
  },
};
const text = (locale: "en" | "tr") => TEXT[locale];
