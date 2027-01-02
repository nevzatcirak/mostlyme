import { useState } from "react";
import { api } from "./api.js";
import { useT } from "./i18n.js";
import { Field, Form, useAction } from "./ui.js";

/** `addresses`: where Google may send people back to, one for each part of the site that they sign in to. */
export function GoogleClient({ addresses, submit, onSaved }: { addresses: string[]; submit: string; onSaved(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [v, set] = useState({ clientId: "", clientSecret: "" });
  return (
    <Form action={action} submit={submit} onSave={async () => { await api("/setup/google", "PUT", v); await onSaved(); }}
      extra={<a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">{t("signin.googleConsole")}</a>}>
      <p>{t("signin.googleSteps")}{[...new Set(addresses)].map((a) => <code key={a} className="block">{a}/api/auth/google/callback</code>)}</p>
      <p><small>{t("signin.googlePublish")}</small></p>
      <Field label={t("signin.clientId")}>{(p) => <input {...p} required autoComplete="off" spellCheck={false} placeholder="….apps.googleusercontent.com" value={v.clientId} onChange={(e) => set({ ...v, clientId: e.target.value })} />}</Field>
      <Field label={t("signin.clientSecret")}>{(p) => <input {...p} type="password" required autoComplete="off" value={v.clientSecret} onChange={(e) => set({ ...v, clientSecret: e.target.value })} />}</Field>
    </Form>
  );
}
