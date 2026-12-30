import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { LOCALES, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { Chat } from "./chat.js";
import { LocaleContext, messages, translate, useLocale, useT, type Locale } from "./i18n.js";
import { ConversationsPanel } from "./conversations.js";
import { KnowledgePanel, SharingPanel } from "./knowledge.js";
import { NotificationsPanel } from "./notifications.js";
import { AssistantPanel, AuditPanel, LimitsPanel, ModelsPanel, ReposPanel } from "./panels.js";
import { takePlace } from "./place.js";
import { SignInButton, Unlock, Wizard } from "./setup.js";
import { Hello, Notice, REPO_URL, useAction } from "./ui.js";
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
    try {
      const next = await api<Status>("/status");
      const place = next.session === "owner" && !location.hash ? takePlace() : null;
      if (place) location.hash = place;
      setStatus(next);
    } catch (e) { setFailure(e instanceof ApiError ? e.message : "internal"); }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { if (status) document.title = status.assistant.name; }, [status]);
  const context = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);

  const [hash, setHash] = useState(location.hash);
  useEffect(() => { const on = () => { setHash(location.hash); scrollTo(0, 0); }; addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  const tab: Tab = query.has("installed") && !hash ? "repos" : TABS.find((x) => `#${x}` === hash.split("/")[0]) ?? "knowledge";
  const owner = status?.session === "owner" && status.onboardingDone;
  // The owner sees the chat exactly as a visitor does.
  const dashboard = owner && !(hash === "#ask" && status.visitor.chat);
  return (
    <LocaleContext value={context}>
      <header>
        <a className="brand" href="/"><Nev />OpenWhoami</a>
        {dashboard && <Nav tab={tab} />}
        <div className="row">
          {dashboard && status.visitor.chat && <a className="button quiet" href="#ask">{translate(locale, "nav.ask", { name: status.assistant.name })}</a>}
          {!dashboard && <><LanguagePicker />{status?.session === "owner" && <SignOut refresh={refresh} />}</>}
        </div>
      </header>
      <main className={dashboard ? "wide" : undefined}>
        {error && <div className="dismiss"><Notice code={error} /><button type="button" className="quiet" aria-label="×" onClick={() => setError(null)}>×</button></div>}
        {failure ? <><Notice code={failure} /><button type="button" onClick={() => void refresh()}>{translate(locale, "retry")}</button></>
          : !status ? <p role="status">{translate(locale, "loading")}</p>
          : dashboard ? <Dashboard tab={tab} status={status} refresh={refresh} conversation={hash.startsWith("#conversations/") ? hash.slice(15) : null} />
          : owner ? <><p className="crumb"><a href="#knowledge">{translate(locale, "nav.back")}</a></p><Public status={status} refresh={refresh} /></>
          : status.session !== "none" ? <Wizard key={status.session} status={status} refresh={refresh} />
          : status.claimed ? <Public status={status} refresh={refresh} />
          : <Unlock refresh={refresh} />}
      </main>
      <footer><a href={REPO_URL}>{translate(locale, "builtWith")}</a></footer>
    </LocaleContext>
  );
}

function LanguagePicker() {
  const t = useT();
  const { locale, setLocale } = useLocale();
  return <select aria-label={t("languageLabel")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l} value={l}>{messages[l].language}</option>)}</select>;
}

function SignOut({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  return <><Notice code={action.error} /><button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api("/auth/logout", "POST"); await refresh(); })}>{t("signOut")}</button></>;
}

function Public({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  return (
    <>
      {status.visitor.chat ? <Chat key={status.visitor.access} status={status} refresh={refresh} />
        : <Hello name={status.assistant.name}>{t("public.soon")}</Hello>}
      {status.session === "none" && <details><summary>{t("public.ownerSignIn")}</summary>{status.logins.map((p) => <SignInButton key={p} provider={p} />)}</details>}
    </>
  );
}

const SETTINGS = ["assistant", "models", "limits", "notifications", "repos"] as const;
const TABS = ["conversations", "knowledge", "sharing", "audit", "settings", ...SETTINGS] as const;
type Tab = (typeof TABS)[number];
const isSetting = (tab: Tab) => (SETTINGS as readonly Tab[]).includes(tab);

function Nav({ tab }: { tab: Tab }) {
  const t = useT();
  const at = isSetting(tab) ? "settings" : tab;
  return <nav aria-label={t("nav.label")}>{(["conversations", "knowledge", "sharing", "audit", "settings"] as const).map((x) => <a key={x} href={`#${x}`} aria-current={x === at ? "page" : undefined}>{t(`nav.${x}`)}</a>)}</nav>;
}

function Dashboard({ tab, status, refresh, conversation }: { tab: Tab; status: Status; refresh(): Promise<void>; conversation: string | null }) {
  const t = useT();
  return (
    <div className="dash">
      {isSetting(tab) && <p className="crumb"><a href="#settings">{t("nav.settings")}</a></p>}
      <h1>{tab === "conversations" ? t("conversations.title") : t(`nav.${tab}`)}</h1>
      {tab === "conversations" && <ConversationsPanel status={status} id={conversation} />}
      {tab === "knowledge" && <KnowledgePanel status={status} />}
      {tab === "sharing" && <SharingPanel status={status} onSaved={() => void refresh()} />}
      {tab === "audit" && <AuditPanel />}
      {tab === "settings" && <ul className="list">{SETTINGS.map((x) => <li key={x}><div><a href={`#${x}`}>{t(`nav.${x}`)}</a><small>{t(`settings.${x}`)}</small></div></li>)}
        <li><div><strong>{t("languageLabel")}</strong><small>{t("settings.language")}</small></div><LanguagePicker /></li>
        <li><SignOut refresh={refresh} /></li>
      </ul>}
      {tab === "assistant" && <AssistantPanel onSaved={() => void refresh()} />}
      {tab === "models" && <><p className="lead">{t("models.text")}</p><ModelsPanel /></>}
      {tab === "limits" && <LimitsPanel />}
      {tab === "notifications" && <NotificationsPanel />}
      {tab === "repos" && <ReposPanel status={status} />}
    </div>
  );
}

const Nev = () => (
  <svg role="img" aria-label="NEV" width="45" height="22" viewBox="0 0 293.9 145" fill="currentColor"><g transform="scale(6.126)"><path d="M0 0v23.67h3.45v-13.4l9.88 13.4h4.12L0 0z"/><path d="M14 0h3.45v8.35H14z"/></g><g transform="translate(92.4 0) scale(6.126)"><path d="M0 10.14h12.76v3.17H3.45v7.19h9.31v3.17H0z"/><path d="M0 0h12.76v3.17H0z"/></g><g transform="translate(156.06 0) scale(6.126)"><path d="M12.85 18.18l-1.61 5.49L0 0h4.22l8.63 18.18z"/><path d="M18.27 0h4.22l-4.94 10.41h-4.22L18.27 0z"/></g></svg>
);

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
