import { useContext, useEffect, useRef, useState } from "react";
import { CONVERSATION_FILTERS, type Answered, type ConversationAction, type ConversationDetail, type ConversationFilter, type ConversationPage, type ConversationRow, type Retention, type Status } from "../shared/schema.js";
import { api } from "./api.js";
import { Answer } from "./answer.js";
import { brief } from "./dates.js";
import { LocaleContext, useT } from "./i18n.js";
import { Icon } from "./icons.js";
import { Field, Form, Loaded, Notice, useAction, useLoad, useMedia, WIDE } from "./ui.js";

const useWhen = () => {
  const { locale } = useContext(LocaleContext);
  return (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
};

const useWho = () => {
  const t = useT();
  return (r: ConversationRow) =>
    r.who.kind === "anonymous" ? t("conversations.whoAnonymous") : t(r.who.kind === "invitation" ? "conversations.whoInvitation" : "conversations.whoAccount", { label: r.who.label });
};

export type ChatSearch = { text: string; only: ConversationFilter | "" };
const AT_ONCE = 500;
const act = async (ids: string[], action: ConversationAction["action"], until?: string) => {
  for (let i = 0; i < ids.length; i += AT_ONCE) await api("/conversations/actions", "POST", { ids: ids.slice(i, i + AT_ONCE), action, until });
};

/** The owner's view of what visitors said, like a mailbox: a list to search, star and clear out, and one conversation. */
export function ConversationsPanel({ status, id, search, onSearch }: { status: Status; id: string | null; search: ChatSearch; onSearch(s: ChatSearch): void }) {
  const t = useT();
  const wide = useMedia(WIDE);
  // The server is asked once the typing pauses.
  const [asked, setAsked] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search), search.text === asked.text ? 0 : 250);
    return () => clearTimeout(timer);
  }, [search]);
  const query = new URLSearchParams({ ...(asked.text.trim() && { q: asked.text.trim() }), ...(asked.only && { only: asked.only }) }).toString();
  const path = `/conversations?${query}`, loaded = useLoad<ConversationPage>(path);
  const current = useRef(path);
  current.current = path;
  // What is shown may still belong to the search before. Nothing can be done with it then.
  const old = loaded.from !== path || search.text.trim() !== asked.text.trim() || search.only !== asked.only;
  const more = async (next: string) => {
    const older = await api<ConversationPage>(`${path}${query && "&"}before=${encodeURIComponent(next)}`);
    if (current.current === path) loaded.setData((now) => now && { items: [...now.items, ...older.items.filter((o) => !now.items.some((r) => r.id === o.id))], next: older.next });
  };
  const change = (ids: string[], what: Partial<ConversationRow> | null) =>
    loaded.setData((now) => now && { ...now, items: what ? now.items.map((r) => (ids.includes(r.id) ? { ...r, ...what } : r)) : now.items.filter((r) => !ids.includes(r.id)) });
  const thread = id && <Thread key={id} status={status} id={id} back={!wide} starred={loaded.data?.items.find((r) => r.id === id)?.starred} onChange={change} />;
  // Side by side where there is room. A phone shows the list or one conversation.
  if (!wide && id) return thread;
  return (
    <Loaded of={loaded}>
      {(page) => !old && page.items.length === 0 && !query && !search.text ? <p className="empty">{t("conversations.empty")}</p> : (
        <div className="inbox">
          <List page={page} old={old} error={loaded.error} at={id} search={search} onSearch={onSearch} onChange={change} more={more} reload={loaded.load} />
          {wide && (thread || <p className="empty">{t("conversations.pick")}</p>)}
        </div>
      )}
    </Loaded>
  );
}

type Change = (ids: string[], what: Partial<ConversationRow> | null) => void;

function List({ page, old, error, at, search, onSearch, onChange, more, reload }: {
  page: ConversationPage; old: boolean; error: string | null; at: string | null; search: ChatSearch; onSearch(s: ChatSearch): void; onChange: Change; more(next: string): Promise<void>; reload(): void;
}) {
  const t = useT();
  const { locale } = useContext(LocaleContext);
  const who = useWho();
  const action = useAction();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // Only what is in view can be chosen, so nothing unseen is deleted.
  const { items, next } = page;
  const chosen = items.filter((r) => picked.has(r.id)), ids = chosen.map((r) => r.id);
  const all = items.length > 0 && chosen.length === items.length;
  const pick = (id: string, on: boolean) => setPicked((now) => { const then = new Set(now); if (on) then.add(id); else then.delete(id); return then; });
  const busy = action.busy || old;
  // When only some of it worked, the list shows what is so now.
  const run = (work: () => Promise<void>) => action.run(async () => { try { await work(); } catch (e) { reload(); throw e; } });
  const star = (list: string[], on: boolean) => run(async () => { await act(list, on ? "star" : "unstar"); onChange(list, { starred: on }); });
  const starred = chosen.every((r) => r.starred), read = chosen.every((r) => r.read);
  const remove = () => confirm(t("conversations.deleteMany", { count: ids.length })) && void run(async () => {
    await act(ids, "delete");
    setPicked(new Set());
    if (at && ids.includes(at)) location.hash = "#conversations";
    onChange(ids, null);
    reload();
  });
  return (
    <div className="threads">
      <div className="finder">
        <input type="search" aria-label={t("conversations.find")} placeholder={t("conversations.find")} maxLength={200} value={search.text} onChange={(e) => onSearch({ ...search, text: e.target.value })} />
        <select aria-label={t("conversations.filter")} value={search.only} onChange={(e) => onSearch({ ...search, only: e.target.value as ChatSearch["only"] })}>
          <option value="">{t("names.all")}</option>{CONVERSATION_FILTERS.map((x) => <option key={x} value={x}>{t(`conversations.${x}`)}</option>)}
        </select>
      </div>
      {items.length > 0 && (
        <div className="picks">
          <label className="check"><input type="checkbox" disabled={busy} checked={all} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !all; }} onChange={() => setPicked(new Set(all ? [] : items.map((r) => r.id)))} /><span role="status">{chosen.length ? t("knowledge.selected", { count: chosen.length }) : t("conversations.all")}</span></label>
          {chosen.length > 0 && <>
            <button type="button" className="quiet square" disabled={busy} aria-label={t(starred ? "conversations.unstar" : "conversations.star")} title={t(starred ? "conversations.unstar" : "conversations.star")} onClick={() => star(ids, !starred)}><Icon name="star" /></button>
            <button type="button" className="quiet square" disabled={busy} aria-label={t(read ? "conversations.markUnread" : "conversations.markRead")} title={t(read ? "conversations.markUnread" : "conversations.markRead")} onClick={() => run(async () => { await act(ids, read ? "unread" : "read"); onChange(ids, { read: !read }); })}><Icon name={read ? "mail" : "mailOpen"} /></button>
            <button type="button" className="quiet square" disabled={busy} aria-label={t("conversations.deleteChosen")} title={t("conversations.deleteChosen")} onClick={remove}><Icon name="trash" /></button>
          </>}
        </div>
      )}
      <Notice code={action.error ?? error} />
      {error && <button type="button" onClick={reload}>{t("retry")}</button>}
      {search.only === "starred" && <small className="aside">{t("conversations.starHint")}</small>}
      {items.length === 0 && !old && <p className="empty" role="status">{t("conversations.noMatch")}</p>}
      <ul aria-busy={old}>
        {items.map((r) => {
          const name = who(r);
          return (
            <li key={r.id} className={`${r.read ? "" : "unread"}${picked.has(r.id) ? " picked" : ""}`} aria-current={r.id === at ? "true" : undefined}>
              <label className="pick"><input type="checkbox" disabled={busy} aria-label={t("conversations.choose", { name })} checked={picked.has(r.id)} onChange={(e) => pick(r.id, e.target.checked)} /></label>
              <a href={`#conversations/${r.id}`} aria-current={r.id === at ? "page" : undefined}>
                <strong>{name}{!r.read && <span className="unseen"> {t("requests.unread")}</span>}</strong><time dateTime={r.updatedAt}>{brief(r.updatedAt, locale)}</time>
                <span className="say">{r.summary ?? t("conversations.noSummary")}</span>
              </a>
              <button type="button" className="quiet square star" aria-pressed={r.starred} aria-label={`${t("conversations.star")}: ${name}`} disabled={busy} onClick={() => star([r.id], !r.starred)}><Icon name="star" /></button>
            </li>
          );
        })}
      </ul>
      {next && <button type="button" disabled={busy} onClick={() => action.run(() => more(next))}>{t("conversations.more")}</button>}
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

function Thread({ status, id, back, starred, onChange }: { status: Status; id: string; back?: boolean; /** What the list says, when this one is in it. */ starred?: boolean; onChange: Change }) {
  const t = useT();
  const when = useWhen();
  const who = useWho();
  const loaded = useLoad<ConversationDetail>(`/conversations/${id}`);
  const action = useAction();
  const { data, setData } = loaded, unread = data?.read === false;
  // Not being able to note it is no reason to keep the conversation from being read.
  useEffect(() => { if (unread) void act([id], "read", data!.updatedAt).then(() => { setData((c) => c && { ...c, read: true }); onChange([id], { read: true }); }).catch(() => {}); }, [id, unread]);
  return (
    <>
      {back && <p className="crumb"><a href="#conversations">{t("conversations.back")}</a></p>}
      <Loaded of={loaded}>
        {(c) => (
          <article className="thread">
            <div className="head">
              <div><h2>{who(c)}</h2><small>{t(`conversations.access.${c.access}`)}, {when(c.startedAt)}</small></div>
              <button type="button" className="quiet square star" aria-pressed={starred ?? c.starred} aria-label={t("conversations.star")} disabled={action.busy} onClick={() => { const on = !(starred ?? c.starred); void action.run(async () => { await act([id], on ? "star" : "unstar"); loaded.setData({ ...c, starred: on }); onChange([id], { starred: on }); }); }}><Icon name="star" /></button>
              <button type="button" className="quiet" disabled={action.busy} onClick={() => confirm(t("conversations.deleteConfirm")) && void action.run(async () => {
                await api(`/conversations/${id}`, "DELETE");
                location.hash = "#conversations";
                onChange([id], null);
              })}>{t("conversations.delete")}</button>
            </div>
            <Notice code={action.error} />
            <p className="summary">{c.summary ?? t("conversations.noSummary")}</p>
            <ol className="talk">
              {c.thread.map((m, i) => (
                <li key={i} className={m.role}>
                  <span className="unseen">{m.role === "visitor" ? who(c) : status.assistant.name}</span>
                  {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} proof />}
                  {m.how && <How how={m.how} answered={m.role === "assistant"} />}
                </li>
              ))}
            </ol>
          </article>
        )}
      </Loaded>
    </>
  );
}

/** Which model answered, what it looked up, how long it took and what it cost. */
function How({ how, answered }: { how: Answered; /** Whether there are words above it. */ answered: boolean }) {
  const t = useT();
  const { locale } = useContext(LocaleContext);
  const seconds = (ms: number) => t("how.seconds", { n: (ms / 1000).toLocaleString(locale, { maximumFractionDigits: 1 }) });
  const count = (n: number) => n.toLocaleString(locale);
  const tokens = how.steps.reduce((n, s) => n + (s.tokens ?? 0), 0);
  // A small model that is followed by another one handed the question over.
  const handedOver = (i: number) => how.steps[i]!.kind === "small" && !how.steps[i]!.error && i + 1 < how.steps.length;
  return (
    <>
      {!answered && <p className="unanswered">{t(`how.${how.outcome === "ok" ? "error" : how.outcome}`)}</p>}
      <details className="notes">
        <summary>{t("how.title")}</summary>
        <ol>
          {how.steps.map((s, i) => (
            <li key={i}>
              {s.kind === "tool" ? t(`how.tool.${s.name}` as "how.tool.get_profile") : t(handedOver(i) ? "how.handedOver" : `how.${s.kind}`, { model: s.name })}
              <small>{[s.ms >= 50 && seconds(s.ms), s.tokens !== null && t("how.tokens", { n: count(s.tokens) }), s.kind === "tool" && s.facts > 0 && t("how.facts", { n: count(s.facts) }), s.error && t("how.failed")].filter(Boolean).join(" · ")}</small>
            </li>
          ))}
        </ol>
        <small>{[t("how.total", { time: seconds(how.ms) }), how.firstMs !== null && t("how.first", { time: seconds(how.firstMs) }), t("how.tokens", { n: count(tokens) }), how.version && t("how.version", { version: how.version })].filter(Boolean).join(" · ")}</small>
      </details>
    </>
  );
}
