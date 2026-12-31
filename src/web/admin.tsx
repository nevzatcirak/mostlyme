import { useEffect, useState } from "react";
import type { Status } from "../shared/schema.js";
import { api } from "./api.js";
import { useT, type Key } from "./i18n.js";
import { Icon } from "./icons.js";
import { RetentionPanel } from "./conversations.js";
import { InboxPage } from "./inbox.js";
import { KnowledgePage } from "./knowledge.js";
import { NotificationsPanel } from "./notifications.js";
import { AssistantPanel, AuditPanel, LimitsPanel, ModelsPanel, ReposPanel } from "./panels.js";
import { Unlock, Wizard } from "./setup.js";
import { SharingPage } from "./sharing.js";
import { SignInButton } from "./signin.js";
import { LanguagePicker, Notice, useAction, useMedia, Views, WIDE } from "./ui.js";
import "./admin.css";

const SETTINGS = ["assistant", "models", "limits", "rules", "notifications", "repos", "privacy", "audit", "account"] as const;
type Setting = (typeof SETTINGS)[number];
const MENU = [["inbox", "inbox"], ["knowledge", "knowledge"], ["sharing", "sharing"], ["settings", "settings"]] as const;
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
  const page: Page = setting ? "settings" : first === "requests" || first === "conversations" ? "inbox" : MENU.find(([x]) => x === first)?.[0] ?? "knowledge";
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
        <a className="brand" href="/admin"><Nev />MostlyMe</a>
        {dashboard && <nav className="menu" aria-label={t("nav.label")}>{MENU.map(([x, icon]) => <a key={x} href={x === "inbox" ? "#requests" : `#${x}`} aria-current={x === page ? "page" : undefined}><span className="pill"><Icon name={icon} />{x === "inbox" && waiting > 0 && <span className="badge">{waiting}<span className="unseen"> {t("nav.waiting")}</span></span>}</span><span className="name">{t(`nav.${x}`)}</span></a>)}</nav>}
        <div className="top-end">
          {dashboard ? status.visitor.chat && <a className="button" href={status.publicUrl} target="_blank" rel="noreferrer"><span>{t("nav.open")}</span><Icon name="open" /></a>
            : <><LanguagePicker />{status.session === "owner" && <SignOut refresh={refresh} />}</>}
        </div>
      </header>
      <main className={dashboard ? "page wide" : "page"}>
        {error && <div className="dismiss"><Notice code={error} /><button type="button" className="quiet square" aria-label={t("close")} onClick={clearError}><Icon name="close" /></button></div>}
        {dashboard ? (
          page === "inbox" ? <InboxPage status={status} waiting={waiting} refresh={refresh} tab={first === "conversations" ? "conversations" : "requests"} id={rest[0] ?? null} />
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

const Nev = () => (
  <svg role="img" aria-label="NEV" width="45" height="22" viewBox="0 0 293.9 145" fill="currentColor"><g transform="scale(6.126)"><path d="M0 0v23.67h3.45v-13.4l9.88 13.4h4.12L0 0z"/><path d="M14 0h3.45v8.35H14z"/></g><g transform="translate(92.4 0) scale(6.126)"><path d="M0 10.14h12.76v3.17H3.45v7.19h9.31v3.17H0z"/><path d="M0 0h12.76v3.17H0z"/></g><g transform="translate(156.06 0) scale(6.126)"><path d="M12.85 18.18l-1.61 5.49L0 0h4.22l8.63 18.18z"/><path d="M18.27 0h4.22l-4.94 10.41h-4.22L18.27 0z"/></g></svg>
);
