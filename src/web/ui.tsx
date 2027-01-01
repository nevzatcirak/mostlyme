import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError } from "./api.js";
import { LOCALES } from "../shared/schema.js";
import { Icon } from "./icons.js";
import { messages, useLocale, useT, type Locale } from "./i18n.js";

export const REPO_URL = "https://github.com/nevzatcirak/mostlyme";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (props: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": hint ? `${id}-h` : undefined })}
      {hint && <small id={`${id}-h`}>{hint}</small>}
    </div>
  );
}

export function Notice({ code, children }: { code?: string | null; children?: ReactNode }) {
  const t = useT();
  if (!code && !children) return null;
  return <p className={code ? "notice bad" : "notice"} role={code ? "alert" : "status"}>{code ? t(`error.${code}`) : children}</p>;
}

/** Runs an action and tracks its progress, success and error code. */
export function useAction() {
  const [state, set] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const run = useCallback(async (work: () => Promise<unknown>) => {
    set({ busy: true, error: null, done: false });
    try {
      await work();
      set({ busy: false, error: null, done: true });
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      set({ busy: false, error: e instanceof ApiError ? e.message : "internal", done: false });
    }
  }, []);
  const clear = useCallback(() => set({ busy: false, error: null, done: false }), []);
  return { ...state, run, clear };
}

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  // The path that the data came from, which is the old one while a new one loads.
  const [from, setFrom] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(() => {
    setError(null);
    // An older answer that arrives late must not replace a newer one.
    const mine = ++latest.current;
    api<T>(path).then((d) => { if (mine === latest.current) { setData(d); setFrom(path); } }, (e) => { if (mine === latest.current) setError(e instanceof ApiError ? e.message : "internal"); });
  }, [path]);
  useEffect(load, [load]);
  return { data, setData, error, load, from };
}

export function Loaded<T>({ of, children }: { of: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode }) {
  const t = useT();
  // A failed look in the background keeps what is on the page, and what is being typed there.
  if (of.error && of.data === null) return <><Notice code={of.error} /><button type="button" onClick={of.load}>{t("retry")}</button></>;
  return of.data === null ? <p role="status">{t("loading")}</p> : children(of.data);
}

export function Form({ onSave, submit, action, children, extra }: {
  onSave: () => Promise<unknown>; submit?: string; action: ReturnType<typeof useAction>; children: ReactNode; extra?: ReactNode;
}) {
  const t = useT();
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void action.run(onSave); };
  return (
    <form onSubmit={onSubmit} onChange={() => (action.done || action.error) && action.clear()}>
      {children}
      <Notice code={action.error}>{action.done && !submit ? t("saved") : null}</Notice>
      <div className="row"><button className="primary" disabled={action.busy}>{submit ?? t("save")}</button>{extra}</div>
    </form>
  );
}

/** Something to do on top of the page: a panel on the right on a wide screen, a sheet from the bottom on a phone. */
export function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const t = useT();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  const close = () => ref.current?.close();
  return (
    <dialog ref={ref} className="sheet" aria-labelledby={id} onClose={(e) => { if (e.target === ref.current && !ref.current.open) onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) close(); }}>
      <div className="sheet-in">
        <div className="sheet-head"><h2 id={id}>{title}</h2><button type="button" className="quiet square" aria-label={t("close")} onClick={close}><Icon name="close" /></button></div>
        {children}
      </div>
    </dialog>
  );
}

/** The views of one page: a list at the side on a wide screen, a strip that scrolls on a phone. */
export function Views({ label, items, at, children, className = "" }: { label: string; items: { id: string; label: string; href: string; count?: number }[]; at: string; children: ReactNode; className?: string }) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => { const el = strip.current?.querySelector<HTMLElement>("[aria-current]"); if (el) strip.current!.scrollLeft = el.offsetLeft - 24; }, [at]);
  return (
    <div className={`views ${className}`}>
      <nav ref={strip} aria-label={label}>{items.map((x) => <a key={x.id} href={x.href} aria-current={x.id === at ? "page" : undefined}>{x.label}{!!x.count && <span className="count">{x.count}</span>}</a>)}</nav>
      <div className="view">{children}</div>
    </div>
  );
}

/** Stands for a person. Without a name it is an anonymous visitor. */
export const Avatar = ({ name }: { name: string | null }) => <span className="avatar" aria-hidden="true">{name?.trim() ? [...name.trim()][0]!.toLocaleUpperCase() : <Icon name="person" />}</span>;

export function Copy({ text }: { text: string }) {
  const t = useT();
  const code = useRef<HTMLElement>(null);
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); } catch {
      // Without HTTPS a browser does not allow it, so select the text instead.
      getSelection()?.selectAllChildren(code.current!);
    }
  };
  return <div className="copy"><code ref={code}>{text}</code><button type="button" className="square" aria-label={t(done ? "copied" : "copy")} onClick={() => void copy()}><Icon name={done ? "check" : "copy"} /></button><span role="status" className="unseen">{done ? t("copied") : ""}</span></div>;
}

export function LanguagePicker() {
  const t = useT();
  const { locale, setLocale } = useLocale();
  return <select aria-label={t("languageLabel")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l} value={l}>{messages[l].language}</option>)}</select>;
}

const THEMES = ["device", "light", "dark"] as const;
type Theme = (typeof THEMES)[number];
/** For this browser alone, like the language. `theme.js` applies it before the page is drawn. */
export function ThemePicker() {
  const t = useT();
  const [theme, setTheme] = useState<Theme>(() => THEMES.find((x) => x === document.documentElement.dataset.theme) ?? "device");
  const choose = (next: Theme) => {
    if (next === "device") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
    try { if (next === "device") localStorage.removeItem("mostlyme-theme"); else localStorage.setItem("mostlyme-theme", next); } catch { /* A browser without storage keeps it until the page is closed. */ }
    setTheme(next);
  };
  return <select aria-label={t("theme.label")} value={theme} onChange={(e) => choose(e.target.value as Theme)}>{THEMES.map((x) => <option key={x} value={x}>{t(`theme.${x}`)}</option>)}</select>;
}

export function useMedia(query: string) {
  const [on, set] = useState(() => matchMedia(query).matches);
  useEffect(() => { const m = matchMedia(query), change = () => set(m.matches); change(); m.addEventListener("change", change); return () => m.removeEventListener("change", change); }, [query]);
  return on;
}
/** Room for two columns. The same width as in the style sheets. */
export const WIDE = "(min-width: 60rem)";
