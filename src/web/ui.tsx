import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError } from "./api.js";
import { useT } from "./i18n.js";

export const REPO_URL = "https://github.com/nevzatcirak/openwhoami";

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
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api<T>(path).then(setData, (e) => setError(e instanceof ApiError ? e.message : "internal"));
  }, [path]);
  useEffect(load, [load]);
  return { data, setData, error, load };
}

export function Loaded<T>({ of, children }: { of: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode }) {
  const t = useT();
  if (of.error) return <><Notice code={of.error} /><button type="button" onClick={of.load}>{t("retry")}</button></>;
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

/** The assistant introducing itself. */
export function Hello({ name, children }: { name: string; children: ReactNode }) {
  const t = useT();
  return <div className="hello"><span className="face" aria-hidden="true">{[...name][0]}</span><div><h1>{t("public.greeting", { name })}</h1><p>{children}</p></div></div>;
}
