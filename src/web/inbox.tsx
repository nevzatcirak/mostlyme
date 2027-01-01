import { useEffect, useState } from "react";
import type { RequestAnswer, Status, VisitorRequest } from "../shared/schema.js";
import { api } from "./api.js";
import { ConversationsPanel, type ChatSearch } from "./conversations.js";
import { brief } from "./dates.js";
import { useLocale, useT } from "./i18n.js";
import { Avatar, Field, Form, Loaded, Notice, Sheet, useAction, useLoad, useMedia, WIDE } from "./ui.js";

/** Everything visitors left: what waits for an answer, and what they talked about. */
export function InboxPage({ status, waiting, tab, id, refresh }: { status: Status; waiting: number; tab: "requests" | "conversations"; id: string | null; refresh(): Promise<void> }) {
  const t = useT();
  const wide = useMedia(WIDE);
  // Kept while a phone shows one conversation instead of the list.
  const [search, setSearch] = useState<ChatSearch>({ text: "", only: "" });
  const chats = <ConversationsPanel status={status} id={id} search={search} onSearch={setSearch} />;
  if (!wide && id && tab === "conversations") return chats;
  return (
    <>
      <h1>{t("nav.inbox")}</h1>
      <nav className="segments" aria-label={t("nav.inbox")}>
        <a href="#requests" aria-current={tab === "requests" ? "page" : undefined}>{t("nav.requests")}{waiting > 0 && <span className="badge">{waiting}</span>}</a>
        <a href="#conversations" aria-current={tab === "conversations" ? "page" : undefined}>{t("nav.conversations")}</a>
      </nav>
      {tab === "requests" ? <Requests waiting={waiting} refresh={refresh} /> : chats}
    </>
  );
}

/** One line each, like mail. Opening one marks it as read and shows what can be done with it. */
function Requests({ waiting, refresh }: { waiting: number; refresh(): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<VisitorRequest[]>("/requests");
  // Requests arrive, are answered over MCP and get their mail delivered while this list is open.
  const { load, setData } = loaded;
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load, waiting]);
  const [open, setOpen] = useState<VisitorRequest | null>(null);
  const show = (r: VisitorRequest) => {
    setOpen(r);
    // Not being able to note it is no reason to keep the request from being read.
    if (!r.read) void api<VisitorRequest[]>(`/requests/${r.id}/seen`, "PUT").then(() => { load(); return refresh(); }).catch(() => {});
  };
  return (
    <Loaded of={loaded}>
      {(all) => {
        const shown = open && (all.find((r) => r.id === open.id) ?? open);
        if (!all.length && !shown) return <p className="empty">{t("requests.empty")}</p>;
        // The server puts unread ones first, so that none is cut off. Here a request keeps its place when it is read.
        const byTime = [...all].sort((a, b) => b.at.localeCompare(a.at));
        const list = (title: string, items: VisitorRequest[]) => items.length > 0 && (
          <section className="group">
            <h2>{title}<span className="count">{items.length}</span></h2>
            <ul className="items requests">{items.map((r) => (
              <li key={r.id}><button type="button" className={r.read ? "item" : "item unread"} aria-haspopup="dialog" onClick={() => show(r)}>
                <Avatar name={r.name} />
                <span className="item-name"><b>{r.name}</b>{!r.read && <span className="unseen">{t("requests.unread")}</span>}<small>{r.message}</small></span>
                <span className="item-side"><time dateTime={r.at}>{brief(r.at, locale)}</time>{r.status === "new" ? t(r.kind === "meeting" ? "request.meeting" : "request.message") : t(`requests.state.${r.status}`)}</span>
              </button></li>
            ))}</ul>
          </section>
        );
        return (
          <>
            {list(t("requests.open"), byTime.filter((r) => r.status === "new"))}
            {list(t("requests.finished"), byTime.filter((r) => r.status !== "new"))}
            {shown && <Sheet title={shown.name} onClose={() => setOpen(null)}><Details key={shown.id} request={shown} onChanged={async (next, close) => { if (close) setOpen(null); setData(next); await refresh(); }} /></Sheet>}
          </>
        );
      }}
    </Loaded>
  );
}

function Details({ request: r, onChanged }: { request: VisitorRequest; onChanged(all: VisitorRequest[], close: boolean): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const action = useAction();
  const [answering, setAnswering] = useState<RequestAnswer["status"] | null>(null);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const act = (method: "PUT" | "DELETE", path = "") => action.run(async () => onChanged(await api<VisitorRequest[]>(`/requests/${r.id}${path}`, method), true));
  if (answering) return (
    <>
      <p><button type="button" className="quiet back" onClick={() => setAnswering(null)}>← {t("links.back")}</button></p>
      <h3>{t(answering === "accepted" ? "requests.accept" : answering === "declined" ? "requests.decline" : "requests.sendAnswer")}</h3>
      <AnswerForm request={r} status={answering} onSave={async (a) => { const next = await api<VisitorRequest[]>(`/requests/${r.id}`, "PUT", a); setAnswering(null); await onChanged(next, false); }} />
    </>
  );
  const undecided = r.status === "new" || (r.status === "done" && r.mail === "none");
  return (
    <div className="request">
      <p>{r.message}</p>
      <small>{t(r.kind === "meeting" ? "request.meeting" : "request.message")}{r.time && `: ${r.time}`}, {when(r.at)}</small>
      <small><a href={`mailto:${r.email}`}>{r.email}</a></small>
      {r.status === "done" && r.mail === "none" && <p className="notice">{t("requests.state.done")}{r.reply && `. ${r.reply}`}</p>}
      {(r.status === "accepted" || r.status === "declined" || (r.status === "done" && r.mail !== "none")) && <p className="notice">{t(`requests.state.${r.status}`)}{r.meeting && `, ${when(r.meeting.start)}`}{r.reply && `. ${r.reply}`}<small className={r.mail === "failed" ? "bad" : undefined}>{t(`requests.mail.${r.mail}`)}</small></p>}
      <Notice code={action.error} />
      <div className="row">
        {undecided ? <>
          <button type="button" className="primary" disabled={action.busy} onClick={() => setAnswering("accepted")}>{t("requests.accept")}</button>
          <button type="button" disabled={action.busy} onClick={() => setAnswering("declined")}>{t("requests.decline")}</button>
        </> : <button type="button" disabled={action.busy} onClick={() => setAnswering(r.status as RequestAnswer["status"])}>{t(r.mail === "failed" ? "requests.again" : "requests.change")}</button>}
        {r.status === "new" && <button type="button" disabled={action.busy} onClick={() => act("PUT", "/closed")}>{t("requests.close")}</button>}
      </div>
      {r.status === "new" && <small>{t("requests.closeHint")}</small>}
      <div className="row">
        <a className="button quiet" href={`#conversations/${r.conversation}`}>{t("requests.conversation")}</a>
        <button type="button" className="quiet" disabled={action.busy} onClick={() => confirm(t("requests.deleteConfirm", { name: r.name })) && void act("DELETE")}>{t("requests.delete")}</button>
      </div>
    </div>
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
