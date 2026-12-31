import { useContext, useEffect, useState } from "react";
import { type ConversationDetail, type ConversationPage, type ConversationRow, type Retention, type Status } from "../shared/schema.js";
import { api } from "./api.js";
import { Answer } from "./answer.js";
import { brief } from "./dates.js";
import { LocaleContext, useT } from "./i18n.js";
import { Avatar, Field, Form, Loaded, Notice, useAction, useLoad, useMedia, WIDE } from "./ui.js";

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
  const t = useT();
  const wide = useMedia(WIDE);
  const loaded = useLoad<ConversationPage>("/conversations");
  // Side by side where there is room. A phone shows the list or one conversation.
  if (!wide && id) return <Thread key={id} status={status} id={id} back onDeleted={loaded.load} />;
  return (
    <>
      <Loaded of={loaded}>
        {(first) => first.items.length === 0 ? <p className="empty">{t("conversations.empty")}</p> : (
          <div className="inbox">
            <List first={first} at={id} />
            {wide && (id ? <Thread key={id} status={status} id={id} onDeleted={loaded.load} /> : <p className="empty">{t("conversations.pick")}</p>)}
          </div>
        )}
      </Loaded>
    </>
  );
}

function List({ first, at }: { first: ConversationPage; at: string | null }) {
  const t = useT();
  const { locale } = useContext(LocaleContext);
  const who = useWho();
  const [more, setMore] = useState<ConversationPage | null>(null);
  const action = useAction();
  useEffect(() => setMore(null), [first]);
  const items = [...first.items, ...(more?.items ?? [])];
  const next = more ? more.next : first.next;
  return (
    <div className="threads">
      <ul>
        {items.map((r) => (
          <li key={r.id}>
            <a href={`#conversations/${r.id}`} aria-current={r.id === at ? "page" : undefined}>
              <Avatar name={r.who.label} /><strong>{who(r)}</strong><time dateTime={r.updatedAt}>{brief(r.updatedAt, locale)}</time>
              <span className="say">{r.summary ?? t("conversations.noSummary")}</span>
            </a>
          </li>
        ))}
      </ul>
      <Notice code={action.error} />
      {next && <button type="button" disabled={action.busy} onClick={() => action.run(async () => {
        const page = await api<ConversationPage>(`/conversations?before=${encodeURIComponent(next)}`);
        setMore({ items: [...(more?.items ?? []), ...page.items], next: page.next });
      })}>{t("conversations.more")}</button>}
    </div>
  );
}

export function RetentionPanel({ onSaved }: { onSaved(): void }) {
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

function Thread({ status, id, back, onDeleted }: { status: Status; id: string; back?: boolean; onDeleted(): void }) {
  const t = useT();
  const when = useWhen();
  const who = useWho();
  const loaded = useLoad<ConversationDetail>(`/conversations/${id}`);
  const action = useAction();
  return (
    <>
      {back && <p className="crumb"><a href="#conversations">{t("conversations.back")}</a></p>}
      <Loaded of={loaded}>
        {(c) => (
          <article className="thread">
            <div className="head">
              <div><h2>{who(c)}</h2><small>{t(`conversations.access.${c.access}`)}, {when(c.startedAt)}</small></div>
              <button type="button" className="quiet" disabled={action.busy} onClick={() => confirm(t("conversations.deleteConfirm")) && void action.run(async () => {
                await api(`/conversations/${id}`, "DELETE");
                location.hash = "#conversations";
                onDeleted();
              })}>{t("conversations.delete")}</button>
            </div>
            <Notice code={action.error} />
            <p className="summary">{c.summary ?? t("conversations.noSummary")}</p>
            <ol className="talk">
              {c.thread.map((m, i) => (
                <li key={i} className={m.role}>
                  <span className="unseen">{m.role === "visitor" ? who(c) : status.assistant.name}</span>
                  {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} proof />}
                </li>
              ))}
            </ol>
          </article>
        )}
      </Loaded>
    </>
  );
}
