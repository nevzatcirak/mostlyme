import { useEffect, useState } from "react";
import type { ConnectRequest } from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { useT } from "./i18n.js";
import { Notice, useAction } from "./ui.js";

/** An app asks for the owner's access. Nothing happens until they answer here. */
export function ConnectPage({ request }: { request: string }) {
  const t = useT();
  const action = useAction();
  const [app, setApp] = useState<ConnectRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setApp(null); setError(null);
    api<ConnectRequest>("/connect/look", "POST", { request }).then((a) => { if (current) setApp(a); }, (e) => { if (current) setError(e instanceof ApiError ? e.message : "internal"); });
    return () => { current = false; };
  }, [request]);
  const answer = (allow: boolean) => void action.run(async () => { location.assign((await api<{ location: string }>("/connect", "POST", { request, allow })).location); });
  if (error) return <><h1>{t("connect.title")}</h1><Notice code={error} /><p><a className="button" href="/admin">{t("connect.home")}</a></p></>;
  if (!app) return null;
  return (
    <section className="connect">
      <h1>{t("connect.ask", { name: app.name })}</h1>
      <p>{app.local ? t("connect.local") : t("connect.host")}{!app.local && <strong> {app.host}</strong>}</p>
      {!app.known && <Notice>{t("connect.unknown")}</Notice>}
      <ul>{(["connect.reads", "connect.chats", "connect.answers"] as const).map((k) => <li key={k}>{t(k)}</li>)}</ul>
      <p><small>{t("connect.only")}</small></p>
      <Notice code={action.error} />
      <div className="row"><button type="button" className="primary" disabled={action.busy} onClick={() => answer(true)}>{t("connect.allow")}</button><button type="button" disabled={action.busy} onClick={() => answer(false)}>{t("connect.deny")}</button></div>
    </section>
  );
}
