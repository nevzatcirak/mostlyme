import { useContext, useState } from "react";
import { type ConversationDetail, type ConversationPage, type ConversationRow, type Retention, type Status } from "../shared/schema.js";
import { api } from "./api.js";
import { Answer } from "./chat.js";
import { LocaleContext, useT } from "./i18n.js";
import { Field, Form, Loaded, Notice, useAction, useLoad } from "./ui.js";

const useWhen = () => {
  const { locale } = useContext(LocaleContext);
  return (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
};

const useWho = () => {
  const t = useT();
  return (r: ConversationRow) =>
    r.who.kind === "anonymous" ? t("conversations.whoAnonymous") : t(r.who.kind === "invitation" ? "conversations.whoInvitation" : "conversations.whoAccount", { label: r.who.label });
};

/** The owner's view of what visitors said: a list, one conversation, and how long they are kept. */
export function ConversationsPanel({ status, id }: { status: Status; id: string | null }) {
  return id ? <Thread key={id} status={status} id={id} /> : <List />;
}

function List() {
  const t = useT();
  const when = useWhen();
  const who = useWho();
  const loaded = useLoad<ConversationPage>("/conversations");
  const [more, setMore] = useState<{ items: ConversationRow[]; next: string | null } | null>(null);
  const action = useAction();
  return (
    <>
      <p className="lead">{t("conversations.text")}</p>
      <Loaded of={loaded}>
        {(first) => {
          const items = [...first.items, ...(more?.items ?? [])];
          const next = more ? more.next : first.next;
          return (
            <>
              {items.length === 0 && <p>{t("conversations.empty")}</p>}
              <ul className="list">
                {items.map((r) => (
                  <li key={r.id}>
                    <div>
                      <a href={`#conversations/${r.id}`} aria-label={t("conversations.open", { who: who(r) })}>{who(r)}</a>
                      <span className="tag">{t(`conversations.access.${r.access}`)}</span>
                      <small>{t("conversations.messages", { count: r.messages })}</small>
                      <p className="soft">{r.summary ?? t("conversations.noSummary")}</p>
                    </div>
                    <time dateTime={r.updatedAt}>{when(r.updatedAt)}</time>
                  </li>
                ))}
              </ul>
              <Notice code={action.error} />
              {next && <button type="button" disabled={action.busy} onClick={() => action.run(async () => {
                const page = await api<ConversationPage>(`/conversations?before=${encodeURIComponent(next)}`);
                setMore({ items: [...(more?.items ?? []), ...page.items], next: page.next });
              })}>{t("conversations.more")}</button>}
            </>
          );
        }}
      </Loaded>
      <h2>{t("conversations.retention")}</h2>
      <RetentionPanel onSaved={() => { setMore(null); loaded.load(); }} />
    </>
  );
}

function RetentionPanel({ onSaved }: { onSaved(): void }) {
  const loaded = useLoad<Retention>("/settings/retention");
  return <Loaded of={loaded}>{(value) => <RetentionForm value={value} onSaved={onSaved} />}</Loaded>;
}

function RetentionForm({ value, onSaved }: { value: Retention; onSaved(): void }) {
  const t = useT();
  const action = useAction();
  const [forever, setForever] = useState(value.days === null);
  const [days, setDays] = useState(String(value.days ?? 90));
  return (
    <Form action={action} onSave={async () => { await api("/settings/retention", "PUT", { days: forever ? null : Number(days) }); onSaved(); }}>
      <label className="check"><input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} /><span>{t("conversations.forever")}</span></label>
      {!forever && (
        <Field label={t("conversations.retentionDays")} hint={t("conversations.retentionHint")}>
          {(p) => <input {...p} type="number" inputMode="numeric" min={1} max={3650} step={1} required value={days} onChange={(e) => setDays(e.target.value)} />}
        </Field>
      )}
      {forever && <small>{t("conversations.retentionHint")}</small>}
    </Form>
  );
}

function Thread({ status, id }: { status: Status; id: string }) {
  const t = useT();
  const when = useWhen();
  const who = useWho();
  const loaded = useLoad<ConversationDetail>(`/conversations/${id}`);
  const action = useAction();
  return (
    <>
      <p className="crumb"><a href="#conversations">{t("conversations.back")}</a></p>
      <Loaded of={loaded}>
        {(c) => (
          <>
            <p><strong>{who(c)}</strong><span className="tag">{t(`conversations.access.${c.access}`)}</span>
              <small>{t("conversations.messages", { count: c.messages })} · {t("conversations.started", { time: when(c.startedAt) })}</small></p>
            <div className="card"><h3>{t("conversations.summary")}</h3><p>{c.summary ?? t("conversations.noSummary")}</p></div>
            <ol className="talk">
              {c.thread.map((m, i) => (
                <li key={i} className={m.role}>
                  <span className="unseen">{m.role === "visitor" ? who(c) : status.assistant.name}</span>
                  {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} />}
                </li>
              ))}
            </ol>
            <Notice code={action.error} />
            <div className="row end"><button type="button" disabled={action.busy} onClick={() => confirm(t("conversations.deleteConfirm")) && void action.run(async () => {
              await api(`/conversations/${id}`, "DELETE");
              location.hash = "#conversations";
            })}>{t("conversations.delete")}</button></div>
          </>
        )}
      </Loaded>
    </>
  );
}
