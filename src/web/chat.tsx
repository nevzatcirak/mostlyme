import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CORE_RELATIONS, MAX_MESSAGE, type ChatEvent, type ChatMessage, type Statement, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { useT } from "./i18n.js";
import { SignInButton } from "./setup.js";
import { Hello, Notice, useAction } from "./ui.js";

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

export function Chat({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const id = useId();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [state, setState] = useState<"idle" | "thinking" | "looking" | "writing">("idle");
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const busy = state !== "idle";

  useEffect(() => {
    let current = true;
    api<{ id: string; messages: ChatMessage[] } | null>("/chat").then((c) => {
      if (current && c && !running.current) { setConversation(c.id); setMessages(c.messages); }
    }, () => {});
    return () => { current = false; running.current?.abort(); };
  }, []);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "nearest" }); }, [messages]);

  const send = async (text: string) => {
    if (busy || !text.trim()) return;
    const stop = (running.current = new AbortController());
    const before = messages;
    const answer: ChatMessage = { role: "assistant", content: "", facts: [] };
    const show = () => setMessages([...before, { role: "visitor", content: text, facts: [] }, ...(answer.content ? [{ ...answer }] : [])]);
    setDraft(""); setError(null); setState("thinking"); show();
    let finished = false;
    try {
      for await (const e of ask(text, conversation, stop.signal)) {
        if (e.type === "start") setConversation(e.conversation);
        else if (e.type === "looking") setState("looking");
        else if (e.type === "text") { answer.content += e.text; setState("writing"); show(); }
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
        if (e instanceof ApiError && e.message === "conversation_closed") { setConversation(null); setMessages([]); }
      }
    } finally {
      running.current = null;
      setState("idle");
    }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };

  return (
    <div className="chat">
      {messages.length === 0 && (
        <>
          <Hello name={status.assistant.name}>{t("chat.intro")}</Hello>
          <div className="row">{(["chat.ask1", "chat.ask2", "chat.ask3"] as const).map((k) => <button key={k} type="button" disabled={busy} onClick={() => void send(t(k))}>{t(k)}</button>)}</div>
        </>
      )}
      <ol className="talk">
        {messages.map((m, i) => (
          <li key={i} className={m.role}>
            <span className="unseen">{m.role === "visitor" ? t("chat.you") : status.assistant.name}</span>
            {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} />}
          </li>
        ))}
      </ol>
      <p role="status" className="soft">{state === "thinking" ? t("chat.thinking") : state === "looking" ? t("chat.looking") : ""}</p>
      <Notice code={error} />
      <form onSubmit={submit} className="ask">
        <label htmlFor={id} className="unseen">{t("chat.question")}</label>
        <textarea id={id} rows={2} maxLength={MAX_MESSAGE} value={draft} placeholder={t("chat.question")} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
        {busy ? <button type="button" onClick={() => running.current?.abort()}>{t("chat.stop")}</button>
          : <button className="primary" disabled={!draft.trim()}>{t("chat.send")}</button>}
      </form>
      <div ref={end} />
      <small>{status.visitor.retentionDays === null ? t("chat.privacyForever") : t("chat.privacy", { days: status.visitor.retentionDays })}</small>
      {messages.length > 0 && !busy && <button type="button" className="quiet" onClick={() => { setMessages([]); setConversation(null); setError(null); }}>{t("chat.new")}</button>}
      <Access status={status} refresh={refresh} />
    </div>
  );
}

function Access({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const { access, label, logins } = status.visitor;
  if (access !== "public") {
    return (
      <div className="row access"><small>{t(access === "invited" ? "chat.invited" : "chat.known", { label })}</small>
        <button type="button" className="quiet" disabled={action.busy} onClick={() => action.run(async () => { await api("/visitor/leave", "POST"); await refresh(); })}>{t("chat.leave")}</button>
        <Notice code={action.error} />
      </div>
    );
  }
  return logins.length ? <details><summary>{t("chat.signIn")}</summary><p>{t("chat.signInText")}</p><div className="row">{logins.map((p) => <SignInButton key={p} provider={p} visitor />)}</div></details> : null;
}

/** An answer with numbered notes; each number leads to what the claim rests on. */
export function Answer({ message }: { message: ChatMessage }) {
  const t = useT();
  const base = useId();
  const number = new Map(message.facts.map((f, i) => [f.id, i + 1]));
  const inline = (text: string): ReactNode => text.split(/(\*\*[^*\n]+\*\*|\[f\d+\])/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <b key={i}>{part.slice(2, -2)}</b>;
    if (!/^\[f\d+\]$/.test(part)) return <Fragment key={i}>{part}</Fragment>;
    const n = number.get(part.slice(1, -1));
    return n ? <sup key={i}><a href={`#${base}${n}`} aria-label={t("chat.note", { n })} onClick={(e) => {
      // The address after # belongs to the app, so move there without changing it.
      e.preventDefault();
      const note = document.getElementById(`${base}${n}`);
      note?.closest("details")?.setAttribute("open", "");
      note?.focus();
    }}>{n}</a></sup> : null;
  });
  return (
    <>
      {message.content.split(/\n{2,}/).map((block, i) => {
        const lines = block.split("\n");
        return lines.every((l) => /^\s*[-*] /.test(l)) ? <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>
          : <p key={i}>{inline(block.replace(/^#+ /gm, ""))}</p>;
      })}
      {message.facts.length > 0 && (
        <details className="notes">
          <summary>{t("chat.evidence", { count: message.facts.length })}</summary>
          <ol>{message.facts.map((f, i) => <li key={f.id} id={`${base}${i + 1}`} tabIndex={-1}><Note fact={f} /></li>)}</ol>
        </details>
      )}
    </>
  );
}

function Note({ fact }: { fact: Statement }) {
  const t = useT();
  const relation = (CORE_RELATIONS as readonly string[]).includes(fact.relation) ? t(`relation.${fact.relation as (typeof CORE_RELATIONS)[number]}`) : fact.relation.replaceAll("_", " ");
  const dates = fact.from || fact.to ? ` (${fact.from ?? "…"} – ${fact.to ?? "…"})` : "";
  return (
    <>
      {fact.subject} · {relation} · {[fact.object, fact.detail].filter(Boolean).join(", ")}{dates}
      {fact.evidence.basis === "linked"
        ? fact.evidence.sources.map((s) => <small key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>: “{s.quote}”</small>)
        : <small>{t(fact.evidence.basis === "private_source" ? "chat.privateSource" : "chat.selfDeclared")}</small>}
    </>
  );
}
