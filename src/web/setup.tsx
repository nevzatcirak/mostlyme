import { useState } from "react";
import type { Status } from "../shared/schema.js";
import { api } from "./api.js";
import { useT, type Key } from "./i18n.js";
import { keepPlace } from "./place.js";
import { AssistantPanel, CreateGitHubApp, LimitsPanel, ModelsPanel, ReposPanel } from "./panels.js";
import { Field, Form, Notice, REPO_URL, useAction } from "./ui.js";

export function Unlock({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [code, setCode] = useState("");
  return (
    <>
      <h1>{t("unlock.title")}</h1>
      <p>{t("unlock.text")}</p>
      <Form action={action} submit={t("continue")} onSave={async () => { await api("/setup/unlock", "POST", { code }); await refresh(); }}>
        <Field label={t("unlock.code")} hint={t("unlock.where")}>
          {(p) => <input {...p} required autoFocus autoComplete="off" spellCheck={false} className="mono" value={code} onChange={(e) => setCode(e.target.value)} />}
        </Field>
      </Form>
    </>
  );
}

const STEPS = ["assistant", "signin", "model", "limits", "repos"] as const;
type Step = (typeof STEPS)[number] | "done";

export function Wizard({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const owner = status.session === "owner";
  const [step, setStep] = useState<Step>(
    owner ? (new URLSearchParams(location.search).has("installed") || sessionStorage.getItem("owm-step") === "repos" ? "repos" : "model")
    : status.logins.length || sessionStorage.getItem("owm-step") === "signin" ? "signin" : "assistant");
  // GitHub sends people away and back, so remember where they were.
  const go = (s: Step) => { sessionStorage.setItem("owm-step", s); setStep(s); };
  const finish = useAction();
  const at = STEPS.indexOf(step as never);
  const titles: Record<Step, Key> = { assistant: "assistant.title", signin: "signin.title", model: "models.title", limits: "limits.title", repos: "repos.title", done: "done.title" };
  return (
    <>
      {step !== "done" && (
        <ol className="steps" aria-label={t("steps.label")}>
          {STEPS.map((s, i) => <li key={s} aria-current={s === step ? "step" : undefined} className={i < at ? "past" : undefined}>{t(`steps.${s}`)}</li>)}
        </ol>
      )}
      <h1>{t(titles[step], { name: status.assistant.name })}</h1>
      {step === "assistant" && <AssistantPanel onSaved={() => void refresh()} onDone={() => go("signin")} />}
      {step === "signin" && <><SignIn status={status} refresh={refresh} /><button type="button" className="quiet" onClick={() => go("assistant")}>{t("back")}</button></>}
      {step === "model" && <><p>{t("models.text")}</p><ModelsPanel onDone={() => go("limits")} /></>}
      {step === "limits" && <><LimitsPanel onDone={() => go("repos")} /><button type="button" className="quiet" onClick={() => go("model")}>{t("back")}</button></>}
      {step === "repos" && (
        <><ReposPanel status={status} /><div className="row end">
          <button type="button" className="quiet" onClick={() => go("limits")}>{t("back")}</button>
          <button type="button" className={status.githubApp ? "primary" : ""} onClick={() => go("done")}>{t(status.githubApp ? "continue" : "skip")}</button>
        </div></>
      )}
      {step === "done" && (
        <><p>{t("done.text")}</p><Notice code={finish.error} /><div className="row">
          <a className="button" href={REPO_URL} target="_blank" rel="noreferrer">★ {t("done.star")}</a>
          <button type="button" className="primary" disabled={finish.busy} onClick={() => finish.run(async () => { await api("/settings/onboarding", "PUT", { done: true }); sessionStorage.removeItem("owm-step"); history.replaceState(null, "", "/"); await refresh(); })}>{t("done.dashboard")}</button>
        </div></>
      )}
    </>
  );
}

function SignIn({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const [choice, setChoice] = useState<"github" | "google" | null>(status.logins[0] ?? null);
  return (
    <>
      <p>{t("signin.text")}</p>
      <div className="pair" role="group" aria-label={t("signin.title")}>
        {(["github", "google"] as const).map((p) => (
          <button key={p} type="button" className="choice" aria-pressed={choice === p} onClick={() => setChoice(p)}><strong>{t(`signin.${p}`)}</strong><small>{t(`signin.${p}Text`)}</small></button>
        ))}
      </div>
      {choice && status.logins.includes(choice) ? <><p>{t("signin.ready")}</p><SignInButton provider={choice} /></>
        : choice === "github" ? <CreateGitHubApp />
        : choice === "google" ? <GoogleClient refresh={refresh} /> : null}
    </>
  );
}

export function SignInButton({ provider, visitor = false }: { provider: "github" | "google"; visitor?: boolean }) {
  const t = useT();
  return <p><a className={visitor ? "button" : "button primary"} href={`/api/auth/${provider}/start${visitor ? "?visitor" : ""}`} onClick={() => { if (!visitor) keepPlace(); }}>{t(provider === "github" ? "signin.withGithub" : "signin.withGoogle")}</a></p>;
}

function GoogleClient({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [v, set] = useState({ clientId: "", clientSecret: "" });
  return (
    <Form action={action} submit={t("continue")} onSave={async () => { await api("/setup/google", "PUT", v); await refresh(); }}
      extra={<a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">{t("signin.googleConsole")}</a>}>
      <p>{t("signin.googleSteps")}<code className="block">{location.origin}/api/auth/google/callback</code></p>
      <Field label={t("signin.clientId")}>{(p) => <input {...p} required autoComplete="off" spellCheck={false} placeholder="….apps.googleusercontent.com" value={v.clientId} onChange={(e) => set({ ...v, clientId: e.target.value })} />}</Field>
      <Field label={t("signin.clientSecret")}>{(p) => <input {...p} type="password" required autoComplete="off" value={v.clientSecret} onChange={(e) => set({ ...v, clientSecret: e.target.value })} />}</Field>
    </Form>
  );
}
