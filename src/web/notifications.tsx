import { useState } from "react";
import { PRIVATE_CHAT, type Delivery, type NotificationsState, type NotificationsUpdate, type TelegramChat } from "../shared/notifications.js";
import { api } from "./api.js";
import { useLocale, useT } from "./i18n.js";
import { Field, Form, Loaded, Notice, Sheet, useAction, useLoad } from "./ui.js";

type Props = { state: NotificationsState; set(state: NotificationsState): void };
const hours = Array.from({ length: 24 }, (_, h) => h);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const FORMS = { email: EmailForm, telegram: TelegramForm, when: ScheduleForm };
type Part = keyof typeof FORMS;

export function NotificationsPanel() {
  const t = useT();
  const loaded = useLoad<NotificationsState>("/notifications");
  const [part, setPart] = useState<Part | null>(null);
  const Open = part && FORMS[part];
  return (
    <Loaded of={loaded}>
      {(state) => {
        const { email, telegram, when } = state.config;
        const now: Record<Part, string> = {
          email: email.enabled ? t("notify.on", { to: email.to }) : t("notify.off"),
          telegram: telegram.enabled ? t("notify.on", { to: telegram.chatId }) : t("notify.off"),
          when: t(when === "digest" ? "notify.whenDigest" : "notify.whenInstant"),
        };
        return (
          <>
            <ul className="list">{(["email", "telegram", "when"] as const).map((x) => <li key={x}><div><strong>{t(`notify.${x}`)}</strong><small>{now[x]}</small></div><button type="button" aria-label={`${t("change")}: ${t(`notify.${x}`)}`} onClick={() => setPart(x)}>{t("change")}</button></li>)}</ul>
            <Recent items={state.recent} />
            {Open && <Sheet title={t(`notify.${part}`)} onClose={() => setPart(null)}><Open state={state} set={loaded.setData} /></Sheet>}
          </>
        );
      }}
    </Loaded>
  );
}

const put = async (body: NotificationsUpdate, set: Props["set"]) => { const state = await api<NotificationsState>("/notifications", "PUT", body); set(state); return state.config; };
/** Takes over what the server stored, unless the owner went on typing meanwhile. */
const stored = <T,>(sent: T, saved: T) => (now: T) => (same(now, sent) ? saved : now);

function EmailForm({ state, set }: Props) {
  const t = useT();
  const save = useAction(), test = useAction();
  const [v, setV] = useState(state.config.email);
  const [password, setPassword] = useState("");
  const dirty = password !== "" || !same(v, state.config.email);
  return (
    <section>
      <p>{t("notify.emailText")}</p>
      <Form action={save} onSave={async () => { const saved = await put({ email: v, ...(password && { smtpPassword: password }) }, set); setV(stored(v, saved.email)); setPassword((p) => (p === password ? "" : p)); }}
        extra={<>
          <button type="button" disabled={dirty || test.busy || save.busy} onClick={() => test.run(() => api("/notifications/test/email", "POST"))}>{t("notify.test")}</button>
          {state.smtpPassword && <button type="button" className="quiet" disabled={save.busy} onClick={() => save.run(async () => { const off = { ...state.config.email, enabled: false }; await put({ email: off, smtpPassword: null }, set); setV((now) => ({ ...now, enabled: false })); })}>{t("notify.passwordRemove")}</button>}
        </>}>
        <label className="check"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} /><span>{t("notify.enable")}</span></label>
        <div className="pair">
          <Field label={t("notify.host")}>{(p) => <input {...p} maxLength={253} autoComplete="off" spellCheck={false} placeholder={t("notify.hostExample")} value={v.host} onChange={(e) => setV({ ...v, host: e.target.value })} />}</Field>
          <Field label={t("notify.port")} hint={t("notify.portHint")}>
            {(p) => <input {...p} type="number" required min={1} max={65535} value={Number.isNaN(v.port) ? "" : v.port} onChange={(e) => setV({ ...v, port: e.target.valueAsNumber })} />}
          </Field>
        </div>
        <div className="pair">
          <Field label={t("notify.user")} hint={t("notify.userHint")}>{(p) => <input {...p} maxLength={200} autoComplete="off" value={v.user} onChange={(e) => setV({ ...v, user: e.target.value })} />}</Field>
          <Field label={t("notify.password")} hint={state.smtpPassword ? t("notify.passwordSaved") : undefined}>
            {(p) => <input {...p} type="password" autoComplete="new-password" maxLength={1000} value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        </div>
        <div className="pair">
          <Field label={t("notify.from")}>{(p) => <input {...p} type="email" maxLength={254} value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />}</Field>
          <Field label={t("notify.to")}>{(p) => <input {...p} type="email" maxLength={254} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />}</Field>
        </div>
        <Notice code={test.error}>{test.done && !dirty ? t("notify.testSent") : null}</Notice>
        {dirty && <small>{t("notify.testHint")}</small>}
      </Form>
    </section>
  );
}

function TelegramForm({ state, set }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const save = useAction(), test = useAction(), find = useAction();
  const [v, setV] = useState(state.config.telegram);
  const [chats, setChats] = useState<TelegramChat[] | null>(null);
  const mine = PRIVATE_CHAT.test(v.chatId);
  // Answers name days and hours, so they need the owner's own clock. The browser knows it.
  const { email: _, telegram: before, ...schedule } = state.config;
  const first = v.replies && !before.replies && { schedule: { ...schedule, language: schedule.language ?? locale, timeZone: schedule.timeZone === "UTC" ? Intl.DateTimeFormat().resolvedOptions().timeZone : schedule.timeZone } };
  const [token, setToken] = useState("");
  const dirty = token !== "" || !same(v, state.config.telegram);
  return (
    <section>
      <p>{t("notify.telegramText")}</p>
      <Form action={save} onSave={async () => { const saved = await put({ telegram: v, ...(token && { telegramToken: token }), ...first }, set); setV(stored(v, saved.telegram)); setToken((x) => (x === token ? "" : x)); }}
        extra={<>
          <button type="button" disabled={dirty || test.busy || save.busy} onClick={() => test.run(() => api("/notifications/test/telegram", "POST"))}>{t("notify.test")}</button>
          {state.telegramToken && <button type="button" className="quiet" disabled={save.busy} onClick={() => save.run(async () => { const off = { ...state.config.telegram, enabled: false, replies: false }; await put({ telegram: off, telegramToken: null }, set); setV((now) => ({ ...now, enabled: false, replies: false })); })}>{t("notify.tokenRemove")}</button>}
        </>}>
        <label className="check"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} /><span>{t("notify.enable")}</span></label>
        <div className="pair">
          <Field label={t("notify.token")} hint={state.telegramToken ? t("notify.tokenSaved") : undefined}>
            {(p) => <input {...p} type="password" autoComplete="new-password" maxLength={200} value={token} onChange={(e) => setToken(e.target.value)} />}
          </Field>
          <Field label={t("notify.chat")} hint={t("notify.chatHint")}>
            {(p) => <input {...p} maxLength={40} autoComplete="off" spellCheck={false} value={v.chatId} onChange={(e) => setV({ ...v, chatId: e.target.value, replies: v.replies && PRIVATE_CHAT.test(e.target.value) })} />}
          </Field>
        </div>
        {state.telegramToken && !token && !before.replies && <>
          <p><button type="button" disabled={find.busy} onClick={() => find.run(async () => setChats(await api<TelegramChat[]>("/notifications/telegram/chats")))}>{t("notify.findChat")}</button></p>
          <Notice code={find.error}>{chats && !chats.length ? t("notify.noChat") : null}</Notice>
          {chats && chats.length > 0 && <div className="row">{chats.map((c) => <button key={c.id} type="button" aria-pressed={v.chatId === c.id} onClick={() => setV({ ...v, chatId: c.id })}>{c.name}</button>)}</div>}
        </>}
        <label className="check"><input type="checkbox" disabled={!mine} checked={v.replies} onChange={(e) => setV({ ...v, replies: e.target.checked, enabled: v.enabled || e.target.checked })} /><span>{t("notify.replies")}<small>{t(mine ? "notify.repliesHint" : "notify.repliesPrivate")}</small></span></label>
        {v.replies && <small>{t("notify.repliesZone", { zone: first ? first.schedule.timeZone : schedule.timeZone })}</small>}
        <Notice code={test.error}>{test.done && !dirty ? t("notify.testSent") : null}</Notice>
        {dirty && <small>{t("notify.testHint")}</small>}
      </Form>
    </section>
  );
}

function ScheduleForm({ state, set }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const action = useAction();
  const { email, telegram, ...saved } = state.config;
  // Until something is switched on, the browser's own time zone is the best guess.
  const guess = !email.enabled && !telegram.enabled && saved.timeZone === "UTC" ? Intl.DateTimeFormat().resolvedOptions().timeZone : saved.timeZone;
  const [v, setV] = useState({ ...saved, timeZone: guess });
  const zones = [...new Set(["UTC", v.timeZone, ...Intl.supportedValuesOf("timeZone")])];
  return (
    <section>
      <Form action={action} onSave={() => put({ schedule: v }, set)}>
        <Field label={t("notify.when")}>
          {(p) => (
            <select {...p} value={v.when} onChange={(e) => setV({ ...v, when: e.target.value as typeof v.when })}>
              <option value="instant">{t("notify.whenInstant")}</option>
              <option value="digest">{t("notify.whenDigest")}</option>
            </select>
          )}
        </Field>
        <div className="pair">
          {v.when === "digest" && <Field label={t("notify.hour")}>
              {(p) => <select {...p} value={v.hour} onChange={(e) => setV({ ...v, hour: Number(e.target.value) })}>{hours.map((h) => <option key={h} value={h}>{new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "UTC" }).format(Date.UTC(2000, 0, 1, h))}</option>)}</select>}
          </Field>}
          <Field label={t("notify.zone")}>
              {(p) => <select {...p} value={v.timeZone} onChange={(e) => setV({ ...v, timeZone: e.target.value })}>{zones.map((z) => <option key={z} value={z}>{z}</option>)}</select>}
          </Field>
          <Field label={t("languageLabel")}>
            {(p) => <select {...p} value={v.language ?? ""} onChange={(e) => setV({ ...v, language: (e.target.value || null) as typeof v.language })}><option value="">{t("notify.languageSame")}</option><option value="en">English</option><option value="tr">Türkçe</option></select>}
          </Field>
        </div>
        <Field label={t("notify.who")} hint={t("notify.whoHint")}>
          {(p) => (
            <select {...p} value={v.who} onChange={(e) => setV({ ...v, who: e.target.value as typeof v.who })}>
              <option value="everyone">{t("notify.whoEveryone")}</option>
              <option value="known">{t("notify.whoKnown")}</option>
            </select>
          )}
        </Field>
      </Form>
    </section>
  );
}

/** The latest messages, so a mail server that stopped working shows up here and not only as silence. */
function Recent({ items }: { items: Delivery[] }) {
  const t = useT();
  const { locale } = useLocale();
  return (
    <section>
      <h2>{t("notify.recent")}</h2>
      {items.length === 0 ? <p>{t("notify.none")}</p> : (
        <ul className="list">
          {items.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{t(`notify.${d.channel}.label`)}</strong>
                <span className={d.state === "failed" ? "mark bad" : d.state === "sent" ? "mark" : "mark wait"}>{t(`notify.kind.${d.kind}`)}</span>
                <small>{d.state === "pending" && d.attempts === 0 ? t("notify.state.queued", { time: new Date(d.next ?? d.at).toLocaleTimeString(locale, { timeStyle: "short" }) }) : t(`notify.state.${d.state}`, { attempts: d.attempts })}</small>
                {d.error && d.state !== "sent" && <small className="bad">{t(`error.${d.error}`)}</small>}
              </div>
              <time dateTime={d.at}>{new Date(d.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
