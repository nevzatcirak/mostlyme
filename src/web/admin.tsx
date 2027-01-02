import { useEffect, useState } from "react";
import type { Status } from "../shared/schema.js";
import { api } from "./api.js";
import { useT, type Key } from "./i18n.js";
import { ConnectPage } from "./connect.js";
import { Icon } from "./icons.js";
import { RetentionPanel } from "./conversations.js";
import { InboxPage } from "./inbox.js";
import { KnowledgePage } from "./knowledge.js";
import { Logo, Mark } from "./logo.js";
import { NotificationsPanel } from "./notifications.js";
import { AssistantPanel, AuditPanel, LimitsPanel, ModelsPanel, ReposPanel } from "./panels.js";
import { Unlock, Wizard } from "./setup.js";
import { SharingPage } from "./sharing.js";
import { TodayPage } from "./today.js";
import { SignInButton } from "./signin.js";
import { LanguagePicker, ThemePicker, Notice, useAction, useMedia, Views, WIDE } from "./ui.js";
import "./admin.css";

const SETTINGS = ["assistant", "models", "limits", "rules", "notifications", "repos", "privacy", "audit", "account"] as const;
type Setting = (typeof SETTINGS)[number];
const MENU = [["today", "today"], ["inbox", "inbox"], ["knowledge", "knowledge"], ["sharing", "sharing"], ["settings", "settings"]] as const;
type Page = (typeof MENU)[number][0];

type Props = { status: Status; refresh(): Promise<void>; error: string | null; clearError(): void };

/** The owner's side: setup, sign-in and the dashboard. */
export default function Admin({ status, refresh, error, clearError }: Props) {
  const t = useT();
  const dashboard = status.session === "owner" && status.onboardingDone;
  // Coming back from GitHub: stay with the repositories, also after the query is gone from the address.
  const [hash, setHash] = useState(() => location.hash || (dashboard && new URLSearchParams(location.search).has("installed") ? "#repos" : ""));
  useEffect(() => { const on = () => { setHash(location.hash); scrollTo(0, 0); }; addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  // The page is in the address, so a reload or a link leads back to the same place.
  const [first = "", ...rest] = hash.slice(1).split("/");
  const setting = SETTINGS.find((x) => x === first) ?? null;
  const page: Page = setting ? "settings" : first === "requests" || first === "conversations" ? "inbox" : MENU.find(([x]) => x === first)?.[0] ?? "today";
  // Requests arrive while the dashboard is open. A failed look changes nothing on the page.
  const [waiting, setWaiting] = useState(status.newRequests);
  useEffect(() => setWaiting(status.newRequests), [status]);
  useEffect(() => {
    if (!dashboard) return;
    const look = () => { if (!document.hidden) api<Status>("/status").then((s) => setWaiting(s.newRequests), () => {}); };
    look();
    const timer = setInterval(look, 60_000);
    return () => clearInterval(timer);
  }, [dashboard, page]);
  return (
    <div className="admin">
      <header className="top">
        <a className="brand" href="/admin" aria-label="MostlyMe"><Logo /></a>
        {dashboard && <nav className="menu" aria-label={t("nav.label")}>{MENU.map(([x, icon]) => <a key={x} href={x === "inbox" ? "#requests" : `#${x}`} aria-current={x === page && first !== "connect" ? "page" : undefined}><span className="pill"><Icon name={icon} />{x === "inbox" && waiting > 0 && <span className="badge">{waiting}<span className="unseen"> {t("nav.waiting")}</span></span>}</span><span className="name">{t(`nav.${x}`)}</span></a>)}</nav>}
        <div className="top-end">
          {dashboard ? status.visitor.chat && <a className="assistant-link" href={status.publicUrl} target="_blank" rel="noreferrer" aria-label={t("nav.openNamed", { name: status.assistant.name })} title={t("nav.openNamed", { name: status.assistant.name })}><span className="assistant-mark"><Mark size={18} /></span><span className="assistant-name">{status.assistant.name}</span><Icon name="open" /></a>
            : <><LanguagePicker />{status.session === "owner" && <SignOut refresh={refresh} />}</>}
        </div>
      </header>
      <main className={dashboard ? "page wide" : "page"}>
        {error && <div className="dismiss"><Notice code={error} /><button type="button" className="quiet square" aria-label={t("close")} onClick={clearError}><Icon name="close" /></button></div>}
        {dashboard ? (
          first === "connect" ? <ConnectPage request={rest[0] ?? ""} />
          : page === "today" ? <TodayPage status={status} />
          : page === "inbox" ? <InboxPage status={status} waiting={waiting} refresh={refresh} tab={first === "conversations" ? "conversations" : "requests"} id={rest[0] ?? null} />
          : page === "knowledge" ? <KnowledgePage status={status} view={rest[0]} focus={rest[1]} />
          : page === "sharing" ? <SharingPage status={status} view={rest[0]} onSaved={() => void refresh()} />
          : <SettingsPage status={status} refresh={refresh} at={setting} />
        ) : status.session !== "none" ? <Wizard key={status.session} status={status} refresh={refresh} />
          : status.claimed ? <><h1>{t("public.ownerSignIn")}</h1>{status.logins.map((p) => <SignInButton key={p} provider={p} />)}</>
          : <Unlock refresh={refresh} />}
      </main>
    </div>
  );
}

function SettingsPage({ status, refresh, at }: { status: Status; refresh(): Promise<void>; at: Setting | null }) {
  const t = useT();
  const wide = useMedia(WIDE);
  const name = (x: Setting) => t(`nav.${x}` as Key);
  // A phone shows the list first and then one setting. A wide screen has room for both.
  if (!wide && !at) return <><h1>{t("nav.settings")}</h1><ul className="list links">{SETTINGS.map((x) => <li key={x}><a href={`#${x}`}><strong>{name(x)}</strong><small>{t(`settings.${x}` as Key)}</small></a></li>)}</ul></>;
  const tab = at ?? "assistant";
  return (
    <>
      {wide ? <h1>{t("nav.settings")}</h1> : <><p className="crumb"><a href="#settings">{t("nav.settings")}</a></p><h1>{name(tab)}</h1></>}
      <Views label={t("nav.settings")} at={tab} className="no-strip" items={SETTINGS.map((x) => ({ id: x, label: name(x), href: `#${x}` }))}>
        <p className="lead">{t(`settings.${tab}` as Key)}</p>
        {tab === "assistant" && <AssistantPanel onSaved={() => void refresh()} />}
        {tab === "models" && <ModelsPanel />}
        {(tab === "limits" || tab === "rules") && <LimitsPanel key={tab} only={tab} />}
        {tab === "notifications" && <NotificationsPanel />}
        {tab === "repos" && <ReposPanel status={status} />}
        {tab === "privacy" && <RetentionPanel onSaved={() => void refresh()} />}
        {tab === "audit" && <AuditPanel />}
        {tab === "account" && <ul className="list">
          <li><div><strong>{status.owner?.label}</strong><small>{t(status.owner?.provider === "google" ? "signin.google" : "signin.github")}</small></div><SignOut refresh={refresh} /></li>
          <li><div><strong>{t("languageLabel")}</strong><small>{t("settings.language")}</small></div><LanguagePicker /></li>
          <li><div><strong>{t("theme.label")}</strong><small>{t("settings.language")}</small></div><ThemePicker /></li>
        </ul>}
      </Views>
    </>
  );
}

function SignOut({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  return <><Notice code={action.error} /><button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api("/auth/logout", "POST"); await refresh(); })}>{t("signOut")}</button></>;
}
