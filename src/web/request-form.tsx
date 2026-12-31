import type { ChatState, RequestDraft, SentRequest } from "../shared/schema.js";
import { api } from "./api.js";
import { useLocale, useT } from "./i18n.js";
import { Icon } from "./icons.js";
import { Field, Notice, useAction } from "./ui.js";

/** The one way a request leaves the chat: the visitor reads it, corrects it and sends it. */
export function RequestForm({ draft: v, set, conversation, person, onSent, onCancel }: { draft: RequestDraft; /** Kept by the conversation, so asking something else does not empty the form. */ set(v: RequestDraft): void; conversation: string; person: string; onSent(all: ChatState["requests"]): void; onCancel(): void }) {
  const t = useT();
  const { locale } = useLocale();
  const action = useAction();
  const meeting = v.kind === "meeting";
  return (
    <form className="request" aria-label={t(meeting ? "request.meeting" : "request.message")} onSubmit={(e) => { e.preventDefault(); void action.run(async () => onSent(await api<SentRequest[]>("/requests", "POST", { ...v, conversation, locale }))); }}>
      <h3><Icon name={meeting ? "calendar" : "mail"} />{t(meeting ? "request.meeting" : "request.message")}</h3>
      <div className="pair">
        <Field label={t("request.name")}>{(p) => <input {...p} required maxLength={80} autoComplete="name" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}</Field>
        <Field label={t("request.email")}>{(p) => <input {...p} type="email" required maxLength={254} autoComplete="email" value={v.email} onChange={(e) => set({ ...v, email: e.target.value })} />}</Field>
      </div>
      {meeting && <Field label={t("request.time")}>{(p) => <input {...p} maxLength={200} value={v.time} placeholder={t("request.timeExample")} onChange={(e) => set({ ...v, time: e.target.value })} />}</Field>}
      <Field label={t("request.about")}>{(p) => <textarea {...p} required rows={3} maxLength={1000} value={v.message} onChange={(e) => set({ ...v, message: e.target.value })} />}</Field>
      <Notice code={action.error} />
      <small>{person ? t("request.next", { person }) : t("request.nextOwner")}</small>
      <div className="row"><button className="primary" disabled={action.busy}>{t("request.send")}</button><button type="button" className="quiet" disabled={action.busy} onClick={onCancel}>{t("request.cancel")}</button></div>
    </form>
  );
}

/** What was sent from this conversation, and the answer once there is one. */
export function Sent({ requests }: { requests: SentRequest[] }) {
  const t = useT();
  const { locale } = useLocale();
  return (
    <ul className="sent" role="status">
      {requests.map((r) => (
        <li key={r.id} className={r.status}>
          <Icon name={r.status === "new" ? "clock" : r.status === "declined" ? "close" : "check"} />
          <div><strong>{t(r.kind === "meeting" ? "request.meeting" : "request.message")}</strong><span>{t(`request.state.${r.status}`)}</span>
            {r.meeting && <small>{new Date(r.meeting.start).toLocaleString(locale, { dateStyle: "full", timeStyle: "short" })}{r.meeting.place && `, ${r.meeting.place}`}</small>}
            {r.reply && <small>{r.reply}</small>}</div>
        </li>
      ))}
    </ul>
  );
}
