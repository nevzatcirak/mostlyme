import { useEffect, useState } from "react";
import type { RequestAnswer, Status, VisitorRequest } from "../shared/schema.js";
import { api } from "./api.js";
import { ConversationsPanel } from "./conversations.js";
import { brief } from "./dates.js";
import { useLocale, useT } from "./i18n.js";
import { Avatar, Field, Form, Loaded, Notice, Sheet, useAction, useLoad, useMedia, WIDE } from "./ui.js";

/** Everything visitors left: what waits for an answer, and what they talked about. */
export function InboxPage({ status, waiting, tab, id, refresh }: { status: Status; waiting: number; tab: "requests" | "conversations"; id: string | null; refresh(): Promise<void> }) {
  const t = useT();
  const wide = useMedia(WIDE);
  if (!wide && id && tab === "conversations") return <ConversationsPanel status={status} id={id} />;
  return (
    <>
      {waiting > 0 ? <div className="waiting-for"><h1>{t("requests.waiting", { count: waiting })}</h1><p>{t("requests.waitingText")}</p></div> : <h1>{t("nav.inbox")}</h1>}
      <nav className="segments" aria-label={t("nav.inbox")}>
        <a href="#requests" aria-current={tab === "requests" ? "page" : undefined}>{t("nav.requests")}{waiting > 0 && <span className="badge">{waiting}</span>}</a>
        <a href="#conversations" aria-current={tab === "conversations" ? "page" : undefined}>{t("nav.conversations")}</a>
      </nav>
      {tab === "requests" ? <Requests waiting={waiting} refresh={refresh} /> : <ConversationsPanel status={status} id={id} />}
    </>
  );
}

function Requests({ waiting, refresh }: { waiting: number; refresh(): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<VisitorRequest[]>("/requests");
  // Requests arrive, are answered over MCP and get their mail delivered while this list is open.
  const { load } = loaded;
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load, waiting]);
  const [open, setOpen] = useState<{ r: VisitorRequest; status: RequestAnswer["status"] } | null>(null);
  const action = useAction();
  const answer = async (id: string, body: RequestAnswer) => { loaded.setData(await api<VisitorRequest[]>(`/requests/${id}`, "PUT", body)); await refresh(); };
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Loaded of={loaded}>
      {(all) => all.length === 0 ? <p className="empty">{t("requests.empty")}</p> : (
        <>
          <Notice code={action.error} />
          <ul className="requests">
            {all.map((r) => (
              <li key={r.id} className={r.status}>
                <Avatar name={r.name} />
                <div>
                <div className="request-head"><strong>{r.name}</strong><time dateTime={r.at}>{brief(r.at, locale)}</time></div>
                <p>{r.message}</p>
                <small>{t(r.kind === "meeting" ? "request.meeting" : "request.message")}{r.time && `: ${r.time}`}</small>
                <small><a href={`mailto:${r.email}`}>{r.email}</a></small>
                {r.status !== "new" && <><small className="ink">{t(`requests.state.${r.status}`)}{r.meeting && `, ${when(r.meeting.start)}`}{r.reply && `. ${r.reply}`}</small><small className={r.mail === "failed" ? "bad" : undefined}>{t(`requests.mail.${r.mail}`)}</small></>}
                <div className="row">
                  {r.status === "new" ? <>
                    <button type="button" className="primary" aria-label={`${t("requests.accept")}: ${r.name}`} onClick={() => setOpen({ r, status: "accepted" })}>{t("requests.accept")}</button>
                    <button type="button" aria-label={`${t("requests.decline")}: ${r.name}`} onClick={() => setOpen({ r, status: "declined" })}>{t("requests.decline")}</button>
                  </> : <button type="button" onClick={() => setOpen({ r, status: r.status === "new" ? "accepted" : r.status as RequestAnswer["status"] })}>{t(r.mail === "failed" ? "requests.again" : "requests.change")}</button>}
                  <a className="button quiet" href={`#conversations/${r.conversation}`}>{t("requests.conversation")}</a>
                </div>
                </div>
              </li>
            ))}
          </ul>
          {open && <Sheet title={t(open.status === "accepted" ? "requests.accept" : "requests.decline")} onClose={() => setOpen(null)}><AnswerForm request={open.r} status={open.status} onSave={async (a) => { await answer(open.r.id, a); setOpen(null); }} /></Sheet>}
        </>
      )}
    </Loaded>
  );
}

const local = (d: Date) => new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function AnswerForm({ request: r, status, onSave }: { request: VisitorRequest; status: RequestAnswer["status"]; onSave(a: RequestAnswer): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [reply, setReply] = useState(r.reply);
  const meets = r.kind === "meeting" && status === "accepted";
  const [m, setM] = useState({ at: r.meeting ? local(new Date(r.meeting.start)) : "", minutes: r.meeting?.minutes ?? 30, place: r.meeting?.place ?? "" });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Form action={action} submit={t("requests.sendAnswer")} onSave={() => onSave({ status, reply, meeting: meets && m.at ? { start: new Date(m.at).toISOString(), minutes: m.minutes, place: m.place, zone } : null })}>
      <p className="lead">{r.name}: {r.message}{r.time && <small>{t("request.time")}: {r.time}</small>}</p>
      {meets && <>
        <div className="pair">
          <Field label={t("requests.at")} hint={t("requests.atHint", { zone })}>{(p) => <input {...p} type="datetime-local" min={local(new Date())} value={m.at} onChange={(e) => setM({ ...m, at: e.target.value })} />}</Field>
          <Field label={t("requests.minutes")}>{(p) => <input {...p} type="number" required min={5} max={480} step={5} value={m.minutes || ""} onChange={(e) => setM({ ...m, minutes: Number(e.target.value) })} />}</Field>
        </div>
        <Field label={t("requests.place")} hint={t("requests.placeHint")}>{(p) => <input {...p} maxLength={300} value={m.place} onChange={(e) => setM({ ...m, place: e.target.value })} />}</Field>
      </>}
      <Field label={t("requests.note")} hint={t("requests.noteHint", { email: r.email })}>{(p) => <textarea {...p} rows={3} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />}</Field>
    </Form>
  );
}
