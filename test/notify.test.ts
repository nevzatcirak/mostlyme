import nodemailer from "nodemailer";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NOTIFY_CHANNELS, type NotificationsUpdate } from "../src/shared/notifications.js";
import { createApp } from "../src/server/app.js";
import { BURST_AFTER, RETRY_AFTER_MS, smtpOptions, type Mailer, type NotifyEvent } from "../src/server/notify.js";
import { Browser, http, ScriptedModel, URL_, useWorld, w } from "./harness.js";

useWorld();

const PASSWORD = "hunter2-SMTP-secret";
const TOKEN = "123456:TELEGRAM-secret-token-abcdefghijk";
const EMAIL = { enabled: true, host: "smtp.example.test", port: 587, user: "mailer", from: "bot@me.example", to: "owner@me.example" };
const TELEGRAM = { enabled: true, chatId: "-100123", replies: false };
const SECRETS = [PASSWORD, TOKEN, TOKEN.split(":")[1]!];

type Mail = { raw: string; head: string; body: string; envelope: { from: string; to: string[] }; options: ReturnType<typeof smtpOptions> };
let now: Date;
let mails: Mail[], telegram: { url: string; body: any }[], logs: string[];
let mailFails: (() => unknown) | null, telegramReply: () => Response | Promise<Response>;
let mailerCalls: ReturnType<typeof smtpOptions>[];
let hang = false;

/** The text as the reader's mail program shows it. */
function decode(head: string, body: string) {
  if (/transfer-encoding: base64/i.test(head)) return Buffer.from(body, "base64").toString();
  if (!/transfer-encoding: quoted-printable/i.test(head)) return body;
  return Buffer.from(body.replace(/=\n/g, "").replace(/=([0-9A-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16))), "latin1").toString();
}
const mailer: Mailer = (options) => ({
  async sendMail(message) {
    mailerCalls.push(options as any);
    if (hang) return new Promise(() => {});
    if (mailFails) throw mailFails();
    // The real library turns the message into mail, so header handling is the library's, not a guess of ours.
    const info: any = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" }).sendMail(message);
    const raw = info.message.toString() as string;
    const [head, ...rest] = raw.split("\n\n");
    mails.push({ raw, head: head!, body: decode(head!, rest.join("\n\n")), envelope: info.envelope, options: options as any });
  },
});
const fetchWithTelegram: typeof fetch = async (input, init) => {
  const url = String(input);
  if (!url.startsWith("https://api.telegram.org/")) return http(input, init);
  telegram.push({ url, body: JSON.parse(String(init?.body)) });
  return telegramReply();
};

beforeEach(async () => {
  now = new Date("2026-03-01T10:00:00Z");
  mails = []; telegram = []; logs = []; mailFails = null; mailerCalls = []; hang = false;
  telegramReply = () => Response.json({ ok: true, result: {} });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...a) => void logs.push(a.map(String).join(" ")));
  // Same database, but an app that sends through our fakes and only sends when the test says so.
  w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, fetchWithTelegram, undefined, async ({ model }) => new ScriptedModel(model), { mailer, now: () => now, eager: false });
});
afterEach(() => vi.restoreAllMocks());

const settings = (b: Browser, over: NotificationsUpdate = {}) =>
  b.put("/api/notifications", { email: EMAIL, smtpPassword: PASSWORD, telegram: TELEGRAM, telegramToken: TOKEN, ...over });
async function owner(over: NotificationsUpdate = {}) {
  const b = await new Browser().own();
  const res = await settings(b, over);
  expect(res.status, await res.clone().text()).toBe(200);
  return b;
}
const ev = (n: number, over: Partial<NotifyEvent> = {}): NotifyEvent => ({ kind: "conversation", ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, rank: 1, label: null, text: `Question ${n}`, ...over });
async function happen(...events: NotifyEvent[]) {
  for (const e of events) await w.db.query("INSERT INTO conversations (id, rank) VALUES ($1, $2) ON CONFLICT DO NOTHING", [e.ref, e.rank]);
  for (const e of events) { w.api.notifier.notify(e); await w.api.notifier.idle(); } }
const at = (iso: string) => { now = new Date(iso); return now; };
const tick = (iso?: string) => w.api.notifier.tick(iso ? at(iso) : now);
const everything = async () => JSON.stringify(await Promise.all(["settings", "secrets", "audit_log", "notify_events", "notify_outbox", "notify_state", "conversations", "messages"].map((t) => w.db.query(`SELECT * FROM ${t}`))));
const header = (m: Mail, name: string) => m.head.split("\n").filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));

async function chatSite(b: Browser) {
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: null, fallback: null });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
}
async function ask(b: Browser, text: string, conversation: string | null = null) {
  const res = await b.post("/api/chat", { text, conversation });
  const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
  return { status: res.status, events, text: events.filter((e) => e.type === "text").map((e) => e.text).join(""), id: events.find((e) => e.type === "start")?.conversation as string };
}

test("only the owner reaches the notification routes", async () => {
  const routes = [["GET", "/api/notifications", undefined], ["PUT", "/api/notifications", { schedule: { when: "instant", hour: 8, timeZone: "UTC", who: "everyone" } }],
    ...NOTIFY_CHANNELS.map((c) => ["POST", `/api/notifications/test/${c}`, {}] as const)] as const;
  const call = (b: Browser, [method, path, body]: (typeof routes)[number]) => b.go(path, { method, body });

  const nobody = new Browser();
  for (const r of routes) expect((await call(nobody, r)).status, `${r[0]} ${r[1]}`).toBe(401);

  const setup = new Browser();
  await setup.unlock();
  for (const r of routes) expect((await call(setup, r)).status, `${r[0]} ${r[1]}`).toBe(403);

  const boss = await owner();
  w.gh.user = { id: 55, login: "grace" };
  const visitor = new Browser();
  await visitor.login("github", true);
  expect((await visitor.json("/api/status")).visitor.access).toBe("known");
  for (const r of routes) expect((await call(visitor, r)).status, `${r[0]} ${r[1]}`).toBe(401);

  expect((await boss.go("/api/notifications")).status).toBe(200);
  // Changes only come from this instance's own pages.
  expect((await boss.go("/api/notifications", { method: "PUT", body: {}, origin: "https://evil.example" })).status).toBe(403);
  expect((await boss.post("/api/notifications/test/sms")).status).toBe(400);
});

test("both channels are off by default and settings are validated", async () => {
  const b = await new Browser().own();
  expect(await b.json("/api/notifications")).toMatchObject({
    config: { email: { enabled: false }, telegram: { enabled: false }, when: "instant", who: "everyone" }, smtpPassword: false, telegramToken: false, recent: [],
  });
  const bad = async (body: object) => expect((await b.put("/api/notifications", body)).status, JSON.stringify(body)).toBe(400);
  await bad({ email: { ...EMAIL, to: "a@b.co, evil@x.test" } });
  await bad({ email: { ...EMAIL, to: "a@b.co\r\nBcc: evil@x.test" } });
  await bad({ email: { ...EMAIL, from: "Name <a@b.co>" } });
  await bad({ email: { ...EMAIL, host: "smtp.example.test:25 evil" } });
  await bad({ email: { ...EMAIL, user: "me\r\nRCPT TO:<x@y.z>" } });
  await bad({ telegramToken: "not a token" });
  await bad({ telegram: { enabled: true, chatId: "not a chat" } });
  await bad({ schedule: { when: "digest", hour: 24, timeZone: "UTC", who: "everyone" } });
  await bad({ schedule: { when: "digest", hour: 8, timeZone: "Mars/Olympus", who: "everyone" } });
  // Turning a channel on without what it needs is refused, with a reason.
  expect(await (await b.put("/api/notifications", { email: { ...EMAIL, host: "" } })).json()).toEqual({ error: "notify_email_incomplete" });
  expect(await (await b.put("/api/notifications", { telegram: TELEGRAM })).json()).toEqual({ error: "notify_token_missing" });
  expect(await (await b.put("/api/notifications", { email: EMAIL })).json()).toEqual({ error: "notify_password_missing" });
  expect((await b.json("/api/notifications")).config.email.enabled).toBe(false);
});

test("secrets never come back, are never logged and never end up in a stored error", async () => {
  const b = await owner();
  const bodies: string[] = [];
  const keep = async (res: Response) => { const text = await res.text(); bodies.push(text); return { status: res.status, json: JSON.parse(text) }; };

  const state = await keep(await b.go("/api/notifications"));
  expect(state.json).toMatchObject({ smtpPassword: true, telegramToken: true });
  expect(JSON.stringify(state.json)).not.toMatch(/pass(word)?"\s*:\s*"|token"\s*:\s*"/i);

  // Failures that carry the secret in their own text, the way libraries do.
  mailFails = () => Object.assign(new Error(`Invalid login: 535 ${PASSWORD} for mailer`), { code: "EAUTH", response: PASSWORD });
  expect(await keep(await b.post("/api/notifications/test/email"))).toEqual({ status: 502, json: { error: "notify_smtp_auth" } });
  telegramReply = () => { throw new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage`, { cause: new Error(TOKEN) }); };
  expect(await keep(await b.post("/api/notifications/test/telegram"))).toEqual({ status: 502, json: { error: "notify_unreachable" } });
  telegramReply = () => Response.json({ ok: false, error_code: 401, description: `Unauthorized ${TOKEN}` }, { status: 401 });
  expect((await keep(await b.post("/api/notifications/test/telegram"))).json).toEqual({ error: "notify_token_rejected" });

  // And the same failures while sending real messages, through every retry.
  await happen(ev(1));
  for (let i = 0; i <= RETRY_AFTER_MS.length; i++) await tick(new Date(+now + 31 * 60_000).toISOString());
  bodies.push(JSON.stringify(await b.json("/api/notifications")), JSON.stringify(await b.json("/api/audit")), JSON.stringify(await b.json("/api/status")), JSON.stringify(await b.json("/api/providers")));
  const failed = (await b.json("/api/notifications")).recent.filter((d: any) => d.state === "failed");
  expect(failed.map((d: any) => d.error).sort()).toEqual(["notify_smtp_auth", "notify_token_rejected"]);

  const stored = await everything();
  for (const secret of SECRETS) {
    expect(stored, "database").not.toContain(secret);
    for (const body of bodies) expect(body, "response").not.toContain(secret);
    for (const line of logs) expect(line, "log").not.toContain(secret);
  }
  // Even the Telegram address, which holds the token, is not repeated anywhere.
  for (const line of [...logs, ...bodies, stored]) expect(line).not.toContain("api.telegram.org/bot");
  // The secrets are kept, but sealed.
  expect((await w.db.query("SELECT name FROM secrets WHERE name LIKE 'notify.%' ORDER BY name")).map((r) => r.name)).toEqual(["notify.smtp", "notify.telegram"]);
  expect(await w.api.store.secret("notify.smtp")).toBe(PASSWORD);
});

test("the saved password is deleted when the server, port or user changes, and so never reaches another server", async () => {
  const b = await owner();
  const sends = async () => { mailerCalls = []; return b.post("/api/notifications/test/email"); };
  expect((await sends()).status).toBe(200);
  expect(mails.at(-1)!.options.auth).toEqual({ user: "mailer", pass: PASSWORD });

  // The same server and a new sender keep the password.
  expect((await b.put("/api/notifications", { email: { ...EMAIL, from: "other@me.example" } })).status).toBe(200);
  expect((await b.json("/api/notifications")).smtpPassword).toBe(true);

  for (const change of [{ host: "evil.example.test" }, { port: 2525 }, { user: "someone-else" }]) {
    await settings(b); // back to the original, with a password
    expect((await b.json("/api/notifications")).smtpPassword).toBe(true);
    // Enabled with a user name and no password is refused, so a change has to bring its own password.
    const res = await b.put("/api/notifications", { email: { ...EMAIL, ...change } });
    expect(await res.json(), JSON.stringify(change)).toEqual({ error: "notify_password_missing" });
    expect((await b.json("/api/notifications")).config.email, "nothing half-saved").toMatchObject({ host: EMAIL.host, port: 587, user: "mailer" });
    expect((await b.json("/api/notifications")).smtpPassword).toBe(true);
    // Switched off, the change goes through, and the password is gone with it.
    await b.put("/api/notifications", { email: { ...EMAIL, ...change, enabled: false } });
    expect((await b.json("/api/notifications")).smtpPassword, JSON.stringify(change)).toBe(false);
    mailerCalls = [];
    expect(await (await b.post("/api/notifications/test/email")).json()).toEqual({ error: "notify_password_missing" });
    expect(mailerCalls, "no connection was made").toEqual([]);
  }
  // A changed server does not touch the Telegram token.
  expect((await b.json("/api/notifications")).telegramToken).toBe(true);
  expect(await w.api.store.secret("notify.smtp")).toBeNull();
  const audit = JSON.stringify(await b.json("/api/audit"));
  expect(audit).toContain("addressChanged");
  expect(audit).not.toContain(PASSWORD);
});

test("SMTP needs TLS except on this machine", () => {
  const o = (host: string, port: number) => smtpOptions({ ...EMAIL, host, port }, PASSWORD);
  expect(o("smtp.example.test", 587)).toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false });
  expect(o("smtp.example.test", 25)).toMatchObject({ secure: false, requireTLS: true });
  expect(o("smtp.example.test", 465)).toMatchObject({ secure: true, requireTLS: false });
  for (const local of ["localhost", "LOCALHOST", "127.0.0.1", "::1", "[::1]", "mail.localhost"]) expect(o(local, 25), local).toMatchObject({ requireTLS: false, ignoreTLS: true });
  // Names that merely look local are not.
  for (const far of ["localhost.example.com", "127.0.0.2", "0.0.0.0", "10.0.0.1"]) expect(o(far, 25), far).toMatchObject({ requireTLS: true, ignoreTLS: false });
  expect(o("smtp.example.test", 587)).toMatchObject({ disableFileAccess: true, disableUrlAccess: true, tls: { minVersion: "TLSv1.2" } });
});

/** A bare SMTP server that offers no TLS and no sign-in, and remembers everything it was told. */
async function fakeSmtp(host: string) {
  const seen: string[] = [];
  const server: Server = createServer((socket) => {
    let data = false, buffer = "";
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      for (let i; (i = buffer.indexOf(data ? "\r\n.\r\n" : "\r\n")) >= 0;) {
        const piece = buffer.slice(0, i); buffer = buffer.slice(i + (data ? 5 : 2));
        seen.push(data ? `DATA:${piece}` : piece);
        if (data) { data = false; socket.write("250 queued\r\n"); continue; }
        const cmd = piece.toUpperCase();
        if (cmd.startsWith("EHLO")) socket.write("250-fake\r\n250 8BITMIME\r\n");
        else if (cmd === "STARTTLS") socket.write("502 not supported\r\n");
        else if (cmd === "DATA") { data = true; socket.write("354 go\r\n"); }
        else if (cmd === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((ok) => server.listen(0, host, ok));
  return { seen, port: (server.address() as any).port as number, close: () => new Promise((ok) => server.close(ok)) };
}

test("with the real mail library: plain on this machine, never plain anywhere else", async () => {
  w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, fetchWithTelegram, undefined, async ({ model }) => new ScriptedModel(model), { now: () => now, eager: false });
  const local = await fakeSmtp("127.0.0.1");
  const far = await fakeSmtp("127.0.0.2");
  try {
    const b = await new Browser().own();
    // This machine: no TLS needed, no sign-in asked for.
    await b.put("/api/notifications", { email: { ...EMAIL, host: "127.0.0.1", port: local.port, user: "" } });
    expect((await b.post("/api/notifications/test/email")).status).toBe(200);
    const sent = local.seen.find((l) => l.startsWith("DATA:"))!;
    expect(sent).toMatch(/^DATA:[\s\S]*Content-Type: text\/plain/m);
    expect(local.seen).toContain("RCPT TO:<owner@me.example>");

    // Another machine, with a password, and a server that offers no TLS: refused before anything secret is said.
    await b.put("/api/notifications", { email: { ...EMAIL, host: "127.0.0.2", port: far.port }, smtpPassword: PASSWORD });
    const res = await b.post("/api/notifications/test/email");
    expect(await res.json()).toEqual({ error: "notify_smtp_tls" });
    const heard = far.seen.join("\n");
    expect(heard).not.toMatch(/AUTH/i);
    expect(heard).not.toContain(Buffer.from(PASSWORD).toString("base64"));
    expect(heard).not.toContain("MAIL FROM");
    expect(far.seen.some((l) => l.startsWith("DATA:"))).toBe(false);
  } finally {
    await local.close(); await far.close();
  }
});

test("a new conversation is announced with who, when, the first question and a link", async () => {
  const b = await owner();
  await chatSite(b);
  const first = await ask(new Browser(), "What do you build?");
  expect(first.text).toBe("Hello.");
  await w.api.notifier.idle();
  await tick();
  expect(mails).toHaveLength(1);
  const mail = mails[0]!;
  expect(header(mail, "To")).toEqual(["To: owner@me.example"]);
  expect(mail.envelope).toMatchObject({ from: "bot@me.example", to: ["owner@me.example"] });
  expect(mail.head).toMatch(/Content-Type: text\/plain/);
  expect(mail.head).not.toMatch(/multipart|text\/html/);
  expect(mail.body).toContain("Mostly Me has a new conversation.");
  expect(mail.body).toContain("Who: Anonymous visitor");
  expect(mail.body).toContain("When: Mar 1, 2026, 10:00 AM (UTC)");
  expect(mail.body).toContain("First question: “What do you build?”");
  expect(mail.body).toContain(`Dashboard: ${URL_}/`);
  expect(telegram).toHaveLength(1);
  expect(telegram[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
  expect(telegram[0]!.body).toMatchObject({ chat_id: "-100123", text: mail.body.trimEnd() });
  expect(telegram[0]!.body).not.toHaveProperty("parse_mode");

  // Only the first question of a conversation counts, and the answer's own text is not sent along.
  await ask(new Browser(), "Hi", null).then(() => w.api.notifier.idle());
  mails.length = 0;
  await tick();
  expect(mails).toHaveLength(1);
});

test("the message names signed-in and invited visitors, shortens the question and uses the assistant's language", async () => {
  const b = await owner();
  await chatSite(b);
  w.gh.user = { id: 55, login: "grace" };
  const known = new Browser();
  await known.login("github", true);
  const { url } = await (await b.post("/api/invites", { label: "Acme", days: 7 })).json() as any;
  const invited = new Browser();
  await invited.post("/api/invites/redeem", { token: url.split("#invite=")[1] });
  const long = `${"Tell me about your work. ".repeat(40)}END`;
  const one = await ask(known, long);
  await ask(known, "second message in the same conversation", one.id);
  await ask(invited, "Hello from Acme");
  await w.api.notifier.idle();
  await tick();
  expect(mails.map((m) => /Who: (.*)/.exec(m.body)![1])).toEqual(["Signed in: grace", "Invited: Acme"]);
  const question = /First question: “(.*)”/.exec(mails[0]!.body)![1]!;
  expect([...question].length).toBeLessThanOrEqual(200);
  expect(question.endsWith("…")).toBe(true);
  expect(question).not.toContain("END");

  await b.put("/api/settings/assistant", { name: "Cirak", locale: "tr", tone: "friendly" });
  await ask(new Browser(), "Merhaba");
  await w.api.notifier.idle();
  await tick();
  expect(mails.at(-1)!.body).toContain("Anonim ziyaretçi");
  expect(mails.at(-1)!.body).toContain("Cirak ile yeni bir konuşma başladı.");
});

test("only signed-in and invited visitors, when the owner chooses that", async () => {
  await owner({ schedule: { when: "instant", hour: 8, timeZone: "UTC", who: "known" } });
  await happen(ev(1), ev(2, { rank: 2, label: "grace" }), ev(3, { rank: 3, label: "Acme" }));
  await tick();
  expect(mails.map((m) => /Who: (.*)/.exec(m.body)![1])).toEqual(["Signed in: grace", "Invited: Acme"]);
});

test("nothing visitors write can add a header or a recipient", async () => {
  const b = await owner();
  await chatSite(b);
  await b.put("/api/settings/assistant", { name: "Cirak\r\nBcc: name@evil.test", locale: "en", tone: "friendly" });
  w.gh.user = { id: 55, login: "grace\r\nBcc: account@evil.test\r\n\r\nInjected body" };
  const known = new Browser();
  await known.login("github", true);
  const { url } = await (await b.post("/api/invites", { label: "Acme\r\nBcc: invite@evil.test", days: 7 })).json() as any;
  const invited = new Browser();
  await invited.post("/api/invites/redeem", { token: url.split("#invite=")[1] });
  const evil = "hi\r\nBcc: question@evil.test\r\nSubject: pwned\r\n\r\n<script>alert(1)</script> <b>x</b> [a](http://x) *y* _z_";
  const anon = new Browser();
  for (const visitor of [anon, known, invited]) await ask(visitor, evil);
  await w.api.notifier.idle();
  await tick();
  expect(mails).toHaveLength(3);
  for (const mail of mails) {
    const names = mail.head.split("\n").filter((l) => !/^\s/.test(l)).map((l) => l.split(":")[0]!.toLowerCase());
    expect(names.sort(), mail.head).toEqual(["content-transfer-encoding", "content-type", "date", "from", "message-id", "mime-version", "subject", "to"]);
    // The owner's own assistant name is in the subject, flattened to one line. Nothing from a visitor is.
    expect(mail.head).not.toMatch(/question@|account@|invite@|pwned|Injected/i);
    expect(header(mail, "To")).toEqual(["To: owner@me.example"]);
    expect(mail.envelope.to).toEqual(["owner@me.example"]);
    expect(header(mail, "Content-Type")[0]).toMatch(/^Content-Type: text\/plain/);
    expect(mail.head).not.toMatch(/multipart|text\/html/i);
    // In the body it is still only text, on one line, never at the start of a line of its own.
    const lines = mail.body.split("\n");
    expect(lines.filter((l) => /^(bcc|subject|to|cc):/i.test(l)), mail.body).toEqual([]);
    expect(lines.filter((l) => l.includes("evil.test") || l.includes("Injected"))).toHaveLength(lines.filter((l) => /^(First question|Who|Cirak)/.test(l) && /evil|Injected/.test(l)).length);
  }
  // Telegram carries the same text as it is, with no markup language turned on.
  expect(telegram).toHaveLength(3);
  for (const t of telegram) {
    expect(t.body).not.toHaveProperty("parse_mode");
    expect(t.body.text).toContain("<script>alert(1)</script> <b>x</b>");
    expect(Object.keys(t.body).sort()).toEqual(["chat_id", "link_preview_options", "text"]);
  }
});

test("a digest goes out at the chosen hour in the owner's time zone, also across a daylight saving change", async () => {
  const berlin = { when: "digest" as const, hour: 2, timeZone: "Europe/Berlin", who: "everyone" as const };
  await owner({ schedule: berlin });
  // Spring: on 29 March 2026 the clocks in Berlin skip from 02:00 to 03:00 (at 01:00 UTC).
  at("2026-03-29T00:30:00Z");
  await happen(ev(1));
  await tick("2026-03-29T00:59:00Z");
  expect(mails, "01:59 in Berlin: too early").toHaveLength(0);
  await tick("2026-03-29T01:00:00Z");
  expect(mails, "03:00 in Berlin: the hour was skipped, so it goes now").toHaveLength(1);
  expect(mails[0]!.body).toContain("Summary for Mar 29, 2026: 1 conversation.");
  await tick("2026-03-29T01:30:00Z"); await tick("2026-03-29T20:00:00Z");
  expect(mails, "once a day").toHaveLength(1);

  // Autumn: on 25 October 2026 the hour from 02:00 to 03:00 happens twice (00:00 and 01:00 UTC).
  mails.length = 0;
  at("2026-10-24T22:30:00Z");
  await happen(ev(2));
  await tick("2026-10-24T23:59:00Z");
  expect(mails, "01:59 in Berlin").toHaveLength(0);
  await tick("2026-10-25T00:00:00Z");
  expect(mails, "02:00 the first time").toHaveLength(1);
  at("2026-10-25T00:30:00Z");
  await happen(ev(3));
  await tick("2026-10-25T01:00:00Z");
  expect(mails, "02:00 the second time is not another digest").toHaveLength(1);
  await tick("2026-10-26T00:00:00Z");
  expect(mails, "01:00 the next day").toHaveLength(1);
  await tick("2026-10-26T01:00:00Z");
  expect(mails, "02:00 the next day").toHaveLength(2);
  expect(mails[1]!.body).toContain("1 conversation");
  expect(mails[1]!.body).toContain("Question 3");

  // A day without conversations sends nothing, and so does every hour of it.
  for (const t of ["2026-10-27T00:00:00Z", "2026-10-27T01:00:00Z", "2026-10-27T12:00:00Z", "2026-10-28T12:00:00Z"]) await tick(t);
  expect(mails).toHaveLength(2);
  expect(telegram, "one in spring, two in autumn").toHaveLength(3);
});

test("the digest hour follows the time zone, and a digest of many lists twenty and counts the rest", async () => {
  const b = await owner({ schedule: { when: "digest", hour: 9, timeZone: "Europe/Istanbul", who: "everyone" } });
  at("2026-06-10T03:00:00Z");
  await happen(...Array.from({ length: 25 }, (_, i) => ev(i + 1, { text: `Question ${i + 1} ${"x".repeat(500)}`, rank: i % 2 ? 2 : 1, label: i % 2 ? `user${i}` : null })));
  expect((await b.json("/api/notifications")).recent, "nothing is sent while collecting").toEqual([]);
  await tick("2026-06-10T05:59:00Z");
  expect(mails).toHaveLength(0);
  await tick("2026-06-10T06:00:00Z");
  expect(mails).toHaveLength(1);
  const body = mails[0]!.body;
  expect(body).toContain("25 conversations");
  expect(body.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(20);
  expect(body).toContain("…and 5 more.");
  expect(body).toContain("• 6:00 AM · Anonymous visitor: “Question 1 ");
  expect(body).toContain(`Dashboard: ${URL_}/`);
  // Telegram has to stay under its size limit, so it lists fewer and still counts every conversation.
  const text: string = telegram[0]!.body.text;
  expect(text.length).toBeLessThanOrEqual(4096);
  const shown = text.split("\n").filter((l) => l.startsWith("• ")).length;
  expect(shown).toBeGreaterThan(5);
  expect(shown).toBeLessThanOrEqual(20);
  expect(text).toContain(`…and ${25 - shown} more.`);
});

test("a failed message is tried again with growing pauses, then given up on, and the page shows it", async () => {
  const b = await owner({ telegram: { enabled: false, chatId: "-100123", replies: false } });
  mailFails = () => Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNECTION" });
  const t0 = at("2026-03-01T10:00:00Z");
  await happen(ev(1));
  const attempts = () => mailerCalls.length;
  await tick();
  expect(attempts()).toBe(1);
  expect((await b.json("/api/notifications")).recent[0]).toMatchObject({ state: "pending", attempts: 1, error: "notify_smtp_unreachable" });
  await tick(new Date(+t0 + RETRY_AFTER_MS[0]! - 1000).toISOString());
  expect(attempts(), "not before the pause is over").toBe(1);
  await tick(new Date(+t0 + RETRY_AFTER_MS[0]!).toISOString());
  expect(attempts()).toBe(2);
  const second = +t0 + RETRY_AFTER_MS[0]!;
  await tick(new Date(second + RETRY_AFTER_MS[1]! - 1000).toISOString());
  expect(attempts(), "pauses grow").toBe(2);
  await tick(new Date(second + RETRY_AFTER_MS[1]!).toISOString());
  expect(attempts()).toBe(3);
  const third = second + RETRY_AFTER_MS[1]!;
  await tick(new Date(third + RETRY_AFTER_MS[2]!).toISOString());
  expect(attempts()).toBe(4);
  expect((await b.json("/api/notifications")).recent[0]).toMatchObject({ state: "failed", attempts: 4, error: "notify_smtp_unreachable", next: null });
  for (const day of [1, 2, 3]) await tick(new Date(third + day * 86_400_000).toISOString());
  expect(attempts(), "it gave up").toBe(4);
  expect(logs.filter((l) => l.includes("gave up"))).toEqual(["Notifications: gave up on a email message (notify_smtp_unreachable)."]);
  expect(mails).toHaveLength(0);
});

test("a message that works on a later try arrives once", async () => {
  await owner({ telegram: { enabled: false, chatId: "-100123", replies: false } });
  mailFails = () => Object.assign(new Error("busy"), { code: "ECONNECTION" });
  const t0 = at("2026-03-01T10:00:00Z");
  await happen(ev(1));
  await tick();
  mailFails = null;
  await tick(new Date(+t0 + RETRY_AFTER_MS[0]!).toISOString());
  await tick(new Date(+t0 + 3 * 3_600_000).toISOString());
  expect(mails).toHaveLength(1);
});

test("a restart does not send a message twice", async () => {
  const b = await owner({ telegram: { enabled: false, chatId: "-100123", replies: false } });
  await happen(ev(1));
  // The same conversation reported again, as a second server process or a retry of the caller would.
  await happen(ev(1));
  await tick();
  expect(mails).toHaveLength(1);

  // A fresh process on the same database: what was sent stays sent, and a digest day is not claimed twice.
  const again = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, fetchWithTelegram, undefined, undefined, { mailer, now: () => now, eager: false });
  await again.notifier.tick(now);
  await again.notifier.tick(new Date(+now + 3_600_000));
  expect(mails).toHaveLength(1);

  // A message that was being sent when the process died is not sent again. It is shown as interrupted instead.
  await happen(ev(2));
  await w.db.query("UPDATE notify_outbox SET state = 'sending', claimed_at = $1 WHERE dedupe_key LIKE 'event:%' AND state = 'pending'", [new Date(+now - 10 * 60_000)]);
  await tick();
  await again.notifier.tick(now);
  expect(mails).toHaveLength(1);
  expect((await b.json("/api/notifications")).recent[0]).toMatchObject({ state: "failed", error: "notify_interrupted" });
});

test("a flood of new conversations becomes one message after a handful", async () => {
  const b = await owner();
  const t0 = at("2026-03-01T10:00:00Z");
  await happen(...Array.from({ length: 30 }, (_, i) => ev(i + 1)));
  await tick();
  expect(mails).toHaveLength(BURST_AFTER);
  expect(telegram).toHaveLength(BURST_AFTER);
  expect((await w.db.query("SELECT 1 FROM notify_outbox WHERE kind = 'burst' AND channel = 'email'")).length, "one collecting message").toBe(1);
  await tick(new Date(+t0 + 30 * 60_000).toISOString());
  expect(mails, "still within the hour").toHaveLength(BURST_AFTER);
  await tick(new Date(+t0 + 3_600_000).toISOString());
  expect(mails).toHaveLength(BURST_AFTER + 1);
  expect(telegram).toHaveLength(BURST_AFTER + 1);
  const burst = mails.at(-1)!;
  expect(burst.body).toContain(`${30 - BURST_AFTER} since`);
  expect(burst.body.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(20);
  expect(burst.body).toContain("…and 5 more.");
  expect(burst.head).toMatch(/Subject: Mostly Me: 25 more conversations/);
  await tick(new Date(+t0 + 10 * 3_600_000).toISOString());
  expect(mails).toHaveLength(BURST_AFTER + 1);
  expect((await b.json("/api/notifications")).recent.filter((d: any) => d.state === "failed")).toEqual([]);

  // Quiet again: the next conversation is sent at once.
  at("2026-03-01T14:00:00Z");
  await happen(ev(99));
  await tick();
  expect(mails).toHaveLength(BURST_AFTER + 2);
  expect(mails.at(-1)!.body).toContain("Question 99");
});

test("a mail server that fails or hangs does not affect the visitor's answer", async () => {
  // Sending at once in the background, as in production.
  w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, fetchWithTelegram, undefined, async ({ model }) => new ScriptedModel(model), { mailer, now: () => now, eager: true });
  const b = await owner();
  await chatSite(b);
  telegramReply = () => { throw new Error("network down"); };

  mailFails = () => Object.assign(new Error("boom"), { code: "ECONNECTION" });
  const failing = await ask(new Browser(), "First visitor");
  expect(failing).toMatchObject({ status: 200, text: "Hello." });
  expect(failing.events.at(-1)).toEqual({ type: "done" });

  hang = true;
  const started = Date.now();
  const hanging = await ask(new Browser(), "Second visitor");
  expect(hanging).toMatchObject({ status: 200, text: "Hello." });
  expect(hanging.events.at(-1)).toEqual({ type: "done" });
  expect(Date.now() - started).toBeLessThan(5000);
  const saved = await w.db.query("SELECT role, content FROM messages ORDER BY id");
  expect(saved.map((m) => m.role)).toEqual(["visitor", "assistant", "visitor", "assistant"]);

  // Even a broken queue (no table to write to) only costs the notification.
  await w.db.query("DROP TABLE notify_outbox");
  const broken = await ask(new Browser(), "Third visitor");
  expect(broken).toMatchObject({ status: 200, text: "Hello." });
  await vi.waitFor(() => expect(logs.some((l) => l.includes("could not be queued"))).toBe(true));
});

test("the test button says why it failed", async () => {
  const b = await owner();
  const code = async (channel: string) => (await (await b.post(`/api/notifications/test/${channel}`)).json() as any).error ?? "ok";
  expect(await code("email")).toBe("ok");
  expect(await code("telegram")).toBe("ok");
  for (const [error, expected] of [["EAUTH", "notify_smtp_auth"], ["ETLS", "notify_smtp_tls"], ["EENVELOPE", "notify_smtp_rejected"], ["ESOCKET", "notify_smtp_unreachable"], ["EDNS", "notify_smtp_unreachable"]] as const) {
    mailFails = () => Object.assign(new Error("x"), { code: error });
    expect(await code("email"), error).toBe(expected);
  }
  mailFails = () => new Error("Server does not support STARTTLS");
  expect(await code("email")).toBe("notify_smtp_tls");
  for (const [status, description, expected] of [[401, "Unauthorized", "notify_token_rejected"], [404, "Not Found", "notify_token_rejected"], [400, "Bad Request: chat not found", "notify_chat_not_found"],
    [403, "Forbidden: bot was blocked by the user", "notify_chat_forbidden"], [429, "Too Many Requests", "notify_telegram_failed"], [500, "oops", "notify_telegram_failed"]] as const) {
    telegramReply = () => Response.json({ ok: false, description }, { status });
    expect(await code("telegram"), `${status}`).toBe(expected);
  }
  // Without a saved token or chat there is nothing to try.
  await b.put("/api/notifications", { telegram: { enabled: false, chatId: "-100123", replies: false }, telegramToken: null });
  expect(await code("telegram")).toBe("notify_token_missing");
});

test("every code the notifications can show has a message in both languages", () => {
  const en = JSON.parse(readFileSync("src/web/locales/en.json", "utf8")), tr = JSON.parse(readFileSync("src/web/locales/tr.json", "utf8"));
  const source = ["notify", "notify-routes"].map((f) => readFileSync(`src/server/${f}.ts`, "utf8")).join("\n");
  const codes = new Set([...source.matchAll(/"(notify_\w+)"/g)].map((m) => m[1]));
  expect(codes.size).toBeGreaterThan(10);
  for (const code of codes) for (const lang of [en, tr]) expect(lang, code).toHaveProperty([`error.${code}`]);
  for (const key of ["updated", "tested", "test_failed"]) expect(en).toHaveProperty([`audit.notifications.${key}`]);
});

test("deleting a conversation also removes the copy of its question, and an unsent message with it", async () => {
  const b = await owner();
  await chatSite(b);
  const { id } = await ask(new Browser(), "Something private");
  await w.api.notifier.idle();
  expect((await b.go(`/api/conversations/${id}`, { method: "DELETE" })).status).toBe(200);
  await tick();
  expect(mails).toHaveLength(0);
  expect(telegram).toHaveLength(0);
  expect(await everything()).not.toContain("Something private");
});

test("retention also removes the copies, and questions waiting for a digest that is switched off do not stay", async () => {
  const b = await owner({ schedule: { when: "digest", hour: 23, timeZone: "UTC", who: "everyone" } });
  await chatSite(b);
  const { id } = await ask(new Browser(), "An old question");
  await w.api.notifier.idle();
  await w.db.query("UPDATE conversations SET updated_at = now() - interval '100 days' WHERE id = $1", [id]);
  await w.api.conversations.purge();
  expect(await everything()).not.toContain("An old question");

  await happen(ev(1, { text: "Still waiting" }));
  await settings(b, { schedule: { when: "instant", hour: 8, timeZone: "UTC", who: "everyone" } });
  await tick(new Date(+now + 8 * 86_400_000).toISOString());
  expect(await everything()).not.toContain("Still waiting");
});

test("a conversation deleted before its notification is queued leaves no copy", async () => {
  await owner();
  w.api.notifier.notify(ev(1, { text: "Gone already" })); // No such conversation any more.
  await w.api.notifier.idle();
  expect(await everything()).not.toContain("Gone already");
});

test("a digest never goes back to an earlier date when the time zone changes", async () => {
  const b = await owner({ schedule: { when: "digest", hour: 0, timeZone: "UTC", who: "everyone" } });
  for (const [n, day] of [[1, "2026-03-01"], [2, "2026-03-02"]] as const) { at(`${day}T00:10:00Z`); await happen(ev(n)); await tick(`${day}T00:20:00Z`); }
  expect(mails).toHaveLength(2);
  await settings(b, { schedule: { when: "digest", hour: 0, timeZone: "America/New_York", who: "everyone" } });
  at("2026-03-02T00:31:00Z");
  await happen(ev(3));
  await tick();
  expect(mails, "still 1 March in New York").toHaveLength(2);
  await tick("2026-03-03T05:01:00Z");
  expect(mails).toHaveLength(3);
  expect(mails[2]!.body).toContain("Question 3");
});

test("three rounds at once still send one after another, and idle waits for all of them", async () => {
  await owner({ telegram: { enabled: false, chatId: "-100123", replies: false } });
  await happen(ev(1), ev(2), ev(3));
  const rounds = [w.api.notifier.drain(now), w.api.notifier.drain(now), w.api.notifier.drain(now)];
  await w.api.notifier.idle();
  expect((await w.db.query("SELECT state FROM notify_outbox")).map((r) => r.state)).toEqual(["sent", "sent", "sent"]);
  await Promise.all(rounds);
  expect(mails).toHaveLength(3);
});
