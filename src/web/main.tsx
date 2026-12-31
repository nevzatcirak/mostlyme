import { lazy, StrictMode, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { LOCALES, type Status } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { LocaleContext, translate, type Locale } from "./i18n.js";
import { takePlace } from "./place.js";
import { Notice } from "./ui.js";
import "./style.css";

// Two apps in one build. Visitors get the assistant alone; the dashboard is only fetched at /admin.
const Admin = lazy(() => import("./admin.js"));
const Assistant = lazy(() => import("./assistant.js"));
const atAdmin = location.pathname.startsWith("/admin");

const query = new URLSearchParams(location.search);
const initialError = query.get("error");
if (initialError) history.replaceState(null, "", location.pathname);

/** A visitor reads the page in their own language when it has one. Otherwise the owner's choice applies. */
const browserLocale = navigator.languages.map((l) => LOCALES.find((x) => x === l.slice(0, 2).toLowerCase())).find(Boolean);

/** An invitation is used once and must not stay in the address bar. */
function takeInvite() {
  const token = /^#invite=([\w-]+)$/.exec(location.hash)?.[1];
  if (!token || atAdmin) return null;
  history.replaceState(null, "", location.pathname);
  return api("/invites/redeem", "POST", { token }).then(() => null, (e) => (e instanceof ApiError ? e.message : "internal"));
}
let invited = takeInvite();

function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState(initialError);
  const [chosen, setChosen] = useState<Locale | null>(() => LOCALES.find((l) => l === localStorage.getItem("mostlyme-locale")) ?? null);
  const locale = chosen ?? browserLocale ?? status?.assistant.locale ?? "en";
  const setLocale = useCallback((l: Locale) => { localStorage.setItem("mostlyme-locale", l); setChosen(l); }, []);
  const refresh = useCallback(async () => {
    setFailure(null);
    const refused = await invited;
    if (refused) setError(refused);
    try {
      const next = await api<Status>("/status");
      if (atAdmin) {
        const place = next.session === "owner" && !location.hash ? takePlace() : null;
        if (place) location.hash = place;
      } else if (next.dashboard && (!next.claimed || /^#(conversations|requests)/.test(location.hash))) {
        // Nobody has set this up yet, or an older notification led here.
        return location.replace(`/admin${location.hash}`);
      }
      setStatus(next);
    } catch (e) { setFailure(e instanceof ApiError ? e.message : "internal"); }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    // An invitation opened in a tab that already shows the assistant only changes the address.
    const on = () => { const next = takeInvite(); if (next) { invited = next; setError(null); void refresh(); } };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, [refresh]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { if (status) document.title = atAdmin ? `${status.assistant.name} · ${translate(locale, "nav.back")}` : status.assistant.name; }, [status, locale]);
  const context = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  const Page = atAdmin ? Admin : Assistant;
  const wait = <p role="status" className="wait">{translate(locale, "loading")}</p>;
  return (
    <LocaleContext value={context}>
      {failure ? <div className="page"><Notice code={failure} /><button type="button" onClick={() => void refresh()}>{translate(locale, "retry")}</button></div>
        : !status ? wait
        : <Suspense fallback={wait}><Page status={status} refresh={refresh} error={error} clearError={() => setError(null)} /></Suspense>}
    </LocaleContext>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
