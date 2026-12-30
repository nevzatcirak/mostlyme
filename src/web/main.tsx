import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { LOCALES, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { Chat } from "./chat.js";
import { LocaleContext, messages, translate, useT, type Locale } from "./i18n.js";
import { KnowledgePanel, SharingPanel } from "./knowledge.js";
import nev from "./nev.svg";
import { AssistantPanel, AuditPanel, LimitsPanel, ModelsPanel, ReposPanel } from "./panels.js";
import { SignInButton, Unlock, Wizard } from "./setup.js";
import { Notice, REPO_URL, useAction } from "./ui.js";
import "./style.css";

const query = new URLSearchParams(location.search);
const initialError = query.get("error");
if (initialError) history.replaceState(null, "", "/");

// An invitation works once per page load, and must not stay in the address bar.
const invite = /^#invite=([\w-]+)$/.exec(location.hash)?.[1];
if (invite) history.replaceState(null, "", "/");
const invited = invite ? api("/invites/redeem", "POST", { token: invite }).then(() => null, (e) => (e instanceof ApiError ? e.message : "internal")) : null;

function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState(initialError);
  const [chosen, setChosen] = useState<Locale | null>(() => LOCALES.find((l) => l === localStorage.getItem("owm-locale")) ?? null);
  const locale = chosen ?? status?.assistant.locale ?? "en";
  const setLocale = useCallback((l: Locale) => { localStorage.setItem("owm-locale", l); setChosen(l); }, []);
  const refresh = useCallback(async () => {
    setFailure(null);
    const refused = await invited;
    if (refused) setError(refused);
    try { setStatus(await api<Status>("/status")); } catch (e) { setFailure(e instanceof ApiError ? e.message : "internal"); }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { if (status) document.title = status.assistant.name; }, [status]);
  const context = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);

  const [asking, setAsking] = useState(location.hash === "#ask");
  useEffect(() => { const on = () => setAsking(location.hash === "#ask"); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  const owner = status?.session === "owner" && status.onboardingDone;
  // The owner sees the chat exactly as a visitor does.
  const dashboard = owner && !(asking && status.visitor.chat);
  return (
    <LocaleContext value={context}>
      <header>
        <span className="brand"><img src={nev} alt="NEV" width="49" height="24" /><b>OpenWhoami</b></span>
        <div className="row">
          <select aria-label={translate(locale, "languageLabel")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l} value={l}>{messages[l].language}</option>)}</select>
          {status?.session === "owner" && <SignOut refresh={refresh} />}
        </div>
      </header>
      <main className={dashboard ? "wide" : undefined}>
        {error && <div className="dismiss"><Notice code={error} /><button type="button" className="quiet" aria-label="×" onClick={() => setError(null)}>×</button></div>}
        {failure ? <><Notice code={failure} /><button type="button" onClick={() => void refresh()}>{translate(locale, "retry")}</button></>
          : !status ? <p role="status">{translate(locale, "loading")}</p>
          : dashboard ? <Dashboard status={status} refresh={refresh} />
          : owner ? <><p><a href="#knowledge">← {translate(locale, "nav.back")}</a></p><Public status={status} refresh={refresh} /></>
          : status.session !== "none" ? <Wizard key={status.session} status={status} refresh={refresh} />
          : status.claimed ? <Public status={status} refresh={refresh} />
          : <Unlock refresh={refresh} />}
      </main>
      <footer><a href={REPO_URL}>{translate(locale, "builtWith")}</a></footer>
    </LocaleContext>
  );
}

function SignOut({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  return <><Notice code={action.error} /><button type="button" className="quiet" disabled={action.busy} onClick={() => action.run(async () => { await api("/auth/logout", "POST"); await refresh(); })}>{t("signOut")}</button></>;
}

function Public({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  return (
    <>
      {status.visitor.chat ? <Chat key={status.visitor.access} status={status} refresh={refresh} />
        : <><h1>{t("public.greeting", { name: status.assistant.name })}</h1><p>{t("public.soon")}</p></>}
      {status.session === "none" && <details><summary>{t("public.ownerSignIn")}</summary>{status.logins.map((p) => <SignInButton key={p} provider={p} />)}</details>}
    </>
  );
}

const TABS = ["knowledge", "sharing", "repos", "assistant", "models", "limits", "audit"] as const;
type Tab = (typeof TABS)[number];
function Dashboard({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const read = (): Tab => (query.has("installed") && !location.hash ? "repos" : TABS.find((x) => `#${x}` === location.hash) ?? "knowledge");
  const [tab, setTab] = useState<Tab>(read);
  useEffect(() => { const on = () => setTab(read()); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  return (
    <div className="dash">
      <nav aria-label={t("nav.label")}>{TABS.map((x) => <a key={x} href={`#${x}`} aria-current={x === tab ? "page" : undefined}>{t(`nav.${x}`)}</a>)}{status.visitor.chat && <a href="#ask">{t("nav.ask", { name: status.assistant.name })}</a>}</nav>
      <section>
        <h1>{t(`nav.${tab}`)}</h1>
        {tab === "knowledge" && <KnowledgePanel status={status} />}
        {tab === "sharing" && <SharingPanel status={status} onSaved={() => void refresh()} />}
        {tab === "assistant" && <AssistantPanel onSaved={() => void refresh()} />}
        {tab === "models" && <><p>{t("models.text")}</p><ModelsPanel /></>}
        {tab === "limits" && <LimitsPanel />}
        {tab === "repos" && <ReposPanel status={status} />}
        {tab === "audit" && <AuditPanel />}
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
