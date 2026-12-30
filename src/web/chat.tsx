import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { MAX_MESSAGE, type ChatEvent, type ChatMessage, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { Answer } from "./answer.js";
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

export { Answer, Note } from "./answer.js";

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
            {m.role === "visitor" ? <p>{m.content}</p> : <Answer message={m} send={(q) => void send(q)} busy={busy} />}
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
