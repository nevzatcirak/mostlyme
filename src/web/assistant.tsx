import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MAX_MESSAGE, type ChatEvent, type ChatMessage, type ChatState, type RequestDraft, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { Answer } from "./answer.js";
import { useLocale, useT, type Key } from "./i18n.js";
import { Icon, StopIcon, type IconName } from "./icons.js";
import { Mark } from "./logo.js";
import { RequestForm, Sent } from "./request-form.js";
import { SignInButton } from "./signin.js";
import { LanguagePicker, ThemePicker, Notice, REPO_URL, useAction, useMedia } from "./ui.js";
import { linkNames } from "../shared/links.js";
import { whose } from "./whose.js";
import "./assistant.css";

/** Reads the answer line by line while it is being written. */
async function* ask(text: string, conversation: string | null, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const res = await fetch("/api/chat", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ text, conversation }) });
  if (!res.ok || !res.body) throw new ApiError((await res.json().catch(() => null))?.error ?? "internal");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield JSON.parse(line);
  }
}

type Page = { status: Status; refresh(): Promise<void>; error: string | null; clearError(): void };

/** What visitors see: the assistant and nothing else. */
export default function AssistantPage(page: Page) {
  const t = useT();
  const { status } = page;
  const { access, label } = status.visitor;
  // Another kind of access means another conversation.
  if (status.visitor.chat && status.visitor.signIn !== "required") return <Chat key={`${access}:${label}`} {...page} />;
  return (
    <div className="visit">
      <Bar status={status} refresh={page.refresh} />
      <main className="stage"><div className="column">{status.visitor.chat ? (
        <Greeting status={status} extra={<div className="row">{status.visitor.logins.map((p) => <SignInButton key={p} provider={p} visitor />)}</div>}>{t(status.visitor.logins.length ? "chat.signInFirst" : "chat.inviteOnly")}</Greeting>
      ) : <Greeting status={status}>{t("public.soon")}</Greeting>}<Notice code={page.error} /></div></main>
    </div>
  );
}

const Face = ({ name }: { name: string }) => <span className="face" aria-hidden="true">{[...name][0]}</span>;

function Greeting({ status, children, extra }: { status: Status; children: string; extra?: ReactNode }) {
  const t = useT();
  const { locale } = useLocale();
  const { name, person } = status.assistant;
  return <div className="greeting"><h1>{t("public.greeting", { name })}</h1>{person && <p className="whose">{t("public.whose", { person: whose(person, locale) })}</p>}<p>{children}</p>{extra}<Elsewhere status={status} /></div>;
}

/** Where else to find the owner. */
function Elsewhere({ status }: { status: Status }) {
  const t = useT();
  const { links } = status.visitor;
  if (!links.length) return null;
  return <ul className="elsewhere" aria-label={t("public.elsewhere")}>{linkNames(links).map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer me">{l.name}</a></li>)}</ul>;
}

function Bar({ status, refresh, onNew }: { status: Status; refresh(): Promise<void>; onNew?: () => void }) {
  const t = useT();
  const id = useId();
  const action = useAction();
  const { access, label, logins } = status.visitor;
  const { locale } = useLocale();
  const { name, person } = status.assistant;
  return (
    <header className="bar-top">
      <div className="who"><Face name={name} /><div><strong>{name}</strong>{person && <small>{t("public.whose", { person: whose(person, locale) })}</small>}</div></div>
      {onNew && <button type="button" className="quiet" onClick={onNew}><Icon name="compose" /><span className="wide-only">{t("chat.new")}</span><span className="unseen phone-only">{t("chat.new")}</span></button>}
      <button type="button" className="quiet" popoverTarget={id} aria-label={t("chat.menu")}>{access !== "public" && <span className="guest">{label}</span>}<Icon name="more" /></button>
      <div id={id} popover="auto" className="menu-pop">
        {access !== "public" ? (
          <section>
            <p>{t(access === "invited" ? "chat.invited" : "chat.known", { label })}</p>
            <button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api("/visitor/leave", "POST"); await refresh(); })}>{t("chat.leave")}</button>
            <Notice code={action.error} />
          </section>
        ) : logins.length > 0 && <section><p><strong>{t("chat.signIn")}</strong><small>{t("chat.signInText")}</small></p>{logins.map((p) => <SignInButton key={p} provider={p} visitor />)}</section>}
        <section className="menu-line"><span>{t("languageLabel")}</span><LanguagePicker /></section>
        <section className="menu-line"><span>{t("theme.label")}</span><ThemePicker /></section>
        {status.visitor.links.length > 0 && <section><Elsewhere status={status} /></section>}
        <section>
          {status.session === "owner" && <a href="/admin">{t("nav.back")}</a>}
          <a href={`${REPO_URL}${t("buildYoursPath")}`} target="_blank" rel="noreferrer">{t("buildYours")}</a>
        </section>
      </div>
    </header>
  );
}

/** What the visitor typed stays, unless they have told the assistant something newer. */
const merged = (old: RequestDraft, next: RequestDraft): RequestDraft =>
  ({ kind: next.kind, name: next.name || old.name, email: next.email || old.email, time: next.time || old.time, message: next.message || old.message });

function Chat({ status, refresh, error: pageError, clearError }: Page) {
  const t = useT();
  const id = useId();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [state, setState] = useState<"idle" | "thinking" | "looking" | "writing">("idle");
  const [error, setError] = useState<string | null>(pageError);
  const [form, setForm] = useState<RequestDraft | null>(null);
  const [sent, setSent] = useState<ChatState["requests"]>([]);
  const [paste, setPaste] = useState(false);
  const running = useRef<AbortController | null>(null);
  const stage = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  /** Follow the answer, unless the reader scrolled up to look at something. */
  const follow = useRef(true);
  const touch = useMedia("(pointer: coarse)");
  const busy = state !== "idle";
  const { name, person } = status.assistant;
  // Asking for contact details leads nowhere when this visitor may not see any.
  const asks: { key: "chat.askWho" | "chat.askWhoPerson" | "chat.askFit" | "chat.askProjects" | "chat.askContact" | "chat.askSkills"; hint: Key; icon: IconName }[] = [
    { key: person ? "chat.askWhoPerson" : "chat.askWho", hint: "chat.askWho.hint", icon: "person" },
    { key: "chat.askFit", hint: "chat.askFit.hint", icon: "check" },
    { key: "chat.askProjects", hint: "chat.askProjects.hint", icon: "star" },
    status.visitor.contact ? { key: "chat.askContact", hint: "chat.askContact.hint", icon: "mail" } : { key: "chat.askSkills", hint: "chat.askSkills.hint", icon: "skills" },
  ];

  useEffect(() => {
    let current = true;
    api<ChatState | null>("/chat").then((c) => {
      if (current && c && !running.current) { setConversation(c.id); setMessages(c.messages); setSent(c.requests); }
    }, () => {});
    return () => { current = false; running.current?.abort(); };
  }, []);
  useEffect(() => { if (pageError) setError(pageError); }, [pageError]);
  useLayoutEffect(() => { const s = stage.current; if (s && follow.current && messages.length) s.scrollTop = s.scrollHeight; }, [messages, state, form, sent, paste]);
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = "auto"; b.style.height = `${b.scrollHeight}px`; } }, [draft]);

  const fresh = () => { setMessages([]); setConversation(null); setError(null); setForm(null); setSent([]); setPaste(false); clearError(); if (!touch) box.current?.focus(); };
  const send = async (text: string) => {
    if (busy || !text.trim()) return;
    const stop = (running.current = new AbortController());
    const before = messages;
    const answer: ChatMessage = { role: "assistant", content: "", facts: [] };
    const show = () => setMessages([...before, { role: "visitor", content: text, facts: [] }, ...(answer.content ? [{ ...answer }] : [])]);
    follow.current = true;
    setDraft(""); setPaste(false); setError(null); clearError(); setState("thinking"); show();
    let finished = false;
    try {
      for await (const e of ask(text, conversation, stop.signal)) {
        if (e.type === "start") setConversation(e.conversation);
        else if (e.type === "looking") setState("looking");
        else if (e.type === "text") { answer.content += e.text; setState("writing"); show(); }
        else if (e.type === "request") setForm((old) => (old ? merged(old, e.draft) : e.draft));
        else if (e.type === "paste") setPaste(true);
        else if (e.type === "redo") { answer.content = ""; setState("looking"); show(); }
        else if (e.type === "facts") { answer.facts = e.facts; show(); }
        else if (e.type === "error") throw new ApiError(e.error);
        else finished = true;
      }
      if (!finished) throw new ApiError("network");
    } catch (e) {
      if (!stop.signal.aborted) {
        setError(e instanceof ApiError ? e.message : "network");
        // Nothing was answered, so give the question back for another try.
        if (!answer.content) { setMessages(before); setDraft(text); }
        // The sign-in ran out meanwhile: show the page that offers it again.
        if (e instanceof ApiError && e.message === "visitor_sign_in") void refresh();
        if (e instanceof ApiError && e.message === "conversation_closed") { setConversation(null); setMessages([]); setForm(null); setSent([]); }
      }
    } finally {
      running.current = null;
      setState("idle");
    }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };
  const waiting = state === "thinking" ? t("chat.thinking") : state === "looking" ? t("chat.looking") : "";

  return (
    <div className="visit">
      <Bar status={status} refresh={refresh} onNew={messages.length > 0 && !busy ? fresh : undefined} />
      <main className="stage" ref={stage} onScroll={(e) => { const s = e.currentTarget; follow.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80; }}>
        <div className="column">
          {messages.length === 0 ? (
            <div className="start">
              <Greeting status={status}>{t("chat.intro")}</Greeting>
              <ul className="asks">{asks.map(({ key, hint, icon }) => <li key={key}><button type="button" disabled={busy} onClick={() => { if (key !== "chat.askFit") return void send(t(key, { person })); setDraft(`${t("chat.fitDraft")}\n\n`); box.current?.focus(); }}><Icon name={icon} /><span>{t(key, { person })}<small>{t(hint)}</small></span></button></li>)}</ul>
            </div>
          ) : (
            <ol className="talk">
              {messages.map((m, i) => (
                <li key={i} className={m.role}>
                  <span className="unseen">{m.role === "visitor" ? t("chat.you") : name}</span>
                  {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} links={[...status.visitor.links, ...status.visitor.posts]} send={(q) => void send(q)} busy={busy} />}
                </li>
              ))}
            </ol>
          )}
          {!busy && form && conversation && <RequestForm draft={form} set={setForm} conversation={conversation} person={person} onCancel={() => setForm(null)} onSent={(all) => { setSent(all); setForm(null); }} />}
          {!busy && paste && <Paste onSend={(text) => void send(`${t("chat.fitDraft")}\n\n${text}`)} onCancel={() => setPaste(false)} />}
          {sent.length > 0 && <Sent requests={sent} />}
          {!busy && !form && !paste && messages.length > 0 && status.visitor.signIn === "more" && (
            <aside className="more"><p>{t("chat.more")}</p><div className="row">{status.visitor.logins.map((p) => <SignInButton key={p} provider={p} visitor />)}</div></aside>
          )}
          <p role="status" className={waiting ? "waiting" : "unseen"}>{waiting}</p>
        </div>
      </main>
      <div className="dock">
        <Notice code={error} />
        <form onSubmit={submit} className="composer">
          <label htmlFor={id} className="unseen">{t("chat.question")}</label>
          <textarea ref={box} id={id} rows={1} maxLength={MAX_MESSAGE} value={draft} autoFocus={!touch} placeholder={t(person ? "chat.placeholderPerson" : "chat.question", { person })} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
          {busy ? <button type="button" className="go" aria-label={t("chat.stop")} onClick={() => running.current?.abort()}><StopIcon /></button>
            : <button className="go primary" aria-label={t("chat.send")} disabled={!draft.trim()}><Icon name="send" /></button>}
        </form>
        <small>{status.visitor.retentionDays === null ? t("chat.privacyForever") : t("chat.privacy", { days: status.visitor.retentionDays })}</small>
        {messages.length === 0 && <a className="made" href={REPO_URL} target="_blank" rel="noreferrer"><Mark size={14} />{t("builtWith")}</a>}
      </div>
    </div>
  );
}

/** For an ad on a site that keeps assistants out. */
function Paste({ onSend, onCancel }: { onSend(text: string): void; onCancel(): void }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState("");
  // The address is what did not work. Sent again, it would only lead back here.
  const onlyLink = /^\s*https?:\/\/\S+\s*$/i.test(text), ready = !!text.trim() && !onlyLink;
  return (
    <form className="request" onSubmit={(e) => { e.preventDefault(); if (ready) onSend(text.trim()); }}>
      <h3><Icon name="clip" /><label htmlFor={id}>{t("paste.title")}</label></h3>
      <p><small>{t("paste.hint")}</small></p>
      <textarea id={id} rows={6} maxLength={MAX_MESSAGE - 200} value={text} aria-describedby={`${id}-hint`} onChange={(e) => setText(e.target.value)} />
      <p id={`${id}-hint`} role="status"><small>{onlyLink && t("paste.onlyLink")}</small></p>
      <div className="row"><button className="primary" disabled={!ready}>{t("paste.send")}</button><button type="button" className="quiet" onClick={onCancel}>{t("request.cancel")}</button></div>
    </form>
  );
}
