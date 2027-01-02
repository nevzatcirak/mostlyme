import { useState } from "react";
import { VISIBILITIES, type AccessKey, type Invite, type Sharing, type Status, type Visibility } from "../shared/schema.js";
import { api } from "./api.js";
import { GoogleClient } from "./google-client.js";
import { useLocale, useT } from "./i18n.js";
import { Icon } from "./icons.js";
import { Copy, Field, Form, Loaded, Notice, Sheet, useAction, useLoad, Views } from "./ui.js";

const VIEWS = ["access", "invites", "mcpView", "contact"] as const;

/** What the outside world gets, one question per view. */
export function SharingPage({ status, view, onSaved }: { status: Status; view?: string; onSaved(): void }) {
  const t = useT();
  const loaded = useLoad<Sharing>("/settings/sharing");
  const at = VIEWS.find((x) => x === (view === "mcp" ? "mcpView" : view)) ?? "access";
  const save = async (next: Sharing) => { loaded.setData(await api<Sharing>("/settings/sharing", "PUT", next)); onSaved(); };
  return (
    <>
      <h1>{t("nav.sharing")}</h1>
      <Views label={t("nav.sharing")} at={at} items={VIEWS.map((x) => ({ id: x, label: t(`sharing.${x}`), href: `#sharing/${x === "mcpView" ? "mcp" : x}` }))}>
        <Loaded of={loaded}>
          {(value) => at === "access" ? <Access value={value} status={status} save={save} onSaved={onSaved} />
            : at === "invites" ? <Invites open={value.chat} />
            : at === "mcpView" ? <Mcp value={value} status={status} save={save} />
            : <Contact value={value} save={save} />}
        </Loaded>
      </Views>
    </>
  );
}

type Props = { value: Sharing; save(next: Sharing): Promise<void> };

type Toggle = "chat" | "mcp" | "requests" | "pages";
/** A switch that is saved at once. It moves right away and returns if the server refuses. */
function useSwitches({ value, save }: Props) {
  const t = useT();
  const action = useAction();
  const [moved, setMoved] = useState<Partial<Sharing>>({});
  const toggle = (key: Toggle) => (
    <label className="switch"><span><strong>{t(`sharing.${key}`)}</strong><small>{t(`sharing.${key}Hint`)}</small></span>
      <input type="checkbox" role="switch" checked={moved[key] ?? value[key]} disabled={action.busy} onChange={(e) => { const next = { [key]: e.target.checked }; setMoved(next); void action.run(() => save({ ...value, ...next }).finally(() => setMoved({}))); }} /></label>
  );
  return { toggle, action };
}

function Access({ value, status, save, onSaved }: Props & { status: Status; onSaved(): void }) {
  const t = useT();
  const [google, setGoogle] = useState(false);
  const on = (p: "github" | "google") => status.visitor.logins.includes(p);
  const { toggle, action } = useSwitches({ value, save });
  return (
    <>
      <Notice code={action.error} />
      <section className="share">{toggle("chat")}{value.chat && (status.visitor.chat ? <Copy text={status.publicUrl} /> : <Notice>{t("sharing.noModel")}</Notice>)}
        {value.chat && <Field label={t("sharing.chatFor")} hint={t("sharing.chatForHint")}>
          {(p) => <select {...p} value={value.chatFor} disabled={action.busy} onChange={(e) => { const chatFor = e.target.value as Sharing["chatFor"]; void action.run(() => save({ ...value, chatFor })); }}>{(["everyone", "known"] as const).map((x) => <option key={x} value={x}>{t(`sharing.chatFor.${x}`)}</option>)}</select>}
        </Field>}
        {value.chat && value.chatFor === "known" && !status.visitor.logins.length && <Notice>{t("sharing.noLogin")}</Notice>}</section>
      {value.chat && <section className="share"><strong>{t("sharing.signIn")}</strong><small>{t("sharing.signInHint")}</small>
        <ul className="list">
          <li><div><strong>GitHub</strong><small>{t(on("github") ? "sharing.signInOn" : "sharing.signInNoGithub")}</small></div></li>
          <li><div><strong>Google</strong><small>{t(on("google") ? "sharing.signInOn" : "sharing.signInOff")}</small></div><button type="button" onClick={() => setGoogle(true)}>{t(on("google") ? "change" : "sharing.signInSetUp")}</button></li>
        </ul></section>}
      {value.chat && <section className="share">{toggle("requests")}</section>}
      {value.chat && <section className="share">{toggle("pages")}</section>}
      {google && <Sheet title={t("sharing.googleTitle")} onClose={() => setGoogle(false)}>
        <GoogleClient addresses={[status.publicUrl, ...(status.owner?.provider === "google" ? [location.origin] : [])]} submit={t("save")} onSaved={async () => { setGoogle(false); onSaved(); }} />
      </Sheet>}
    </>
  );
}

function Mcp({ value, status, save }: Props & { status: Status }) {
  const { toggle, action } = useSwitches({ value, save });
  const mcp = `${status.publicUrl}/mcp`;
  return <><Notice code={action.error} /><section className="share">{toggle("mcp")}{value.mcp && <Copy text={mcp} />}</section><Keys status={status} mcp={mcp} /></>;
}

function Keys({ status, mcp }: { status: Status; mcp: string }) {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<AccessKey[]>("/keys");
  const action = useAction(), create = useAction();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const name = status.assistant.name.normalize("NFKD").replace(/[^\w-]+/g, "").toLowerCase() || "mostlyme";
  return (
    <section>
      <h2>{t("apps.title")}</h2><p><small>{t("apps.text")}</small></p><Copy text={`${mcp}/owner`} />
      <div className="head keys"><div><h2>{t("keys.title")}</h2><small>{t("keys.text")}</small></div><button type="button" className="primary" onClick={() => { setKey(null); create.clear(); setAdding(true); }}><Icon name="key" />{t("keys.new")}</button></div>
      <Notice code={action.error} />
      <Loaded of={loaded}>{(keys) => keys.length === 0 ? <p className="empty">{t("keys.none")}</p> : (
        <ul className="list">{keys.map((k) => (
          <li key={k.id}><div><strong>{k.label}</strong><small>{k.app ? `${t("apps.signedIn")} · ` : ""}{k.lastUsedAt ? t("keys.used", { date: new Date(k.lastUsedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) }) : t("keys.unused")}</small></div>
            <button type="button" disabled={action.busy} aria-label={`${t("keys.remove")}: ${k.label}`} onClick={() => confirm(t(k.app ? "apps.removeConfirm" : "keys.removeConfirm", { label: k.label })) && void action.run(async () => { await api(`/keys/${k.id}`, "DELETE"); loaded.load(); })}>{t("keys.remove")}</button></li>
        ))}</ul>
      )}</Loaded>
      {adding && (
        <Sheet title={t("keys.new")} onClose={() => { setAdding(false); setKey(null); }}>
          {key ? <><p role="status">{t("keys.once")}</p><p><strong>Claude Code</strong></p><Copy text={`claude mcp add --transport http ${name}-owner ${mcp} --header "Authorization: Bearer ${key}"`} /><p><strong>{t("keys.other")}</strong><small>{t("keys.otherHint", { url: mcp })}</small></p><Copy text={key} /></> : (
            <Form action={create} submit={t("keys.create")} onSave={async () => { setKey((await api<{ key: string }>("/keys", "POST", { label })).key); setLabel(""); loaded.load(); }}>
              <Field label={t("keys.label")} hint={t("keys.labelHint")}>{(p) => <input {...p} required autoFocus maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />}</Field>
            </Form>
          )}
        </Sheet>
      )}
    </section>
  );
}

function Contact({ value, save }: Props) {
  const t = useT();
  const action = useAction();
  const [v, set] = useState(value);
  return (
    <Form action={action} onSave={() => save({ ...value, contact: v.contact, contactVisibility: v.contactVisibility })}>
      <Field label={t("sharing.reach")} hint={t("sharing.contactHint")}>{(p) => <input {...p} maxLength={200} value={v.contact} onChange={(e) => set({ ...v, contact: e.target.value })} />}</Field>
      <Field label={t("sharing.contactWho")}>
        {(p) => <select {...p} value={v.contactVisibility} onChange={(e) => set({ ...v, contactVisibility: e.target.value as Visibility })}>{VISIBILITIES.map((x) => <option key={x} value={x}>{t(`visibility.${x}`)}</option>)}</select>}
      </Field>
    </Form>
  );
}

function Invites({ open }: { open: boolean }) {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<Invite[]>("/invites");
  const action = useAction(), create = useAction();
  const [adding, setAdding] = useState(false);
  const [v, set] = useState({ label: "", days: 30 });
  const [link, setLink] = useState<string | null>(null);
  const start = () => { setLink(null); create.clear(); setAdding(true); };
  return (
    <>
      <div className="head"><p className="lead">{t("invites.text")}</p><button type="button" className="primary" onClick={start}><Icon name="plus" />{t("invites.new")}</button></div>
      {!open && <Notice>{t("invites.closed")}</Notice>}
      <Notice code={action.error} />
      <Loaded of={loaded}>
        {(invites) => invites.length === 0 ? <p className="empty">{t("invites.none")}</p> : (
          <ul className="list">
            {invites.map((i) => (
              <li key={i.id}>
                <div><strong>{i.label}</strong><small>{t(i.lastUsedAt ? "invites.used" : "invites.unused")} {t("invites.until", { date: new Date(i.expiresAt).toLocaleDateString(locale) })}</small></div>
                <button type="button" disabled={action.busy} aria-label={`${t("invites.withdraw")}: ${i.label}`} onClick={() => action.run(async () => { await api(`/invites/${i.id}`, "DELETE"); loaded.load(); })}>{t("invites.withdraw")}</button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {adding && (
        <Sheet title={t("invites.new")} onClose={() => { setAdding(false); setLink(null); }}>
          {link ? <><p role="status">{t("invites.once")}</p><Copy text={link} /></> : (
            <Form action={create} submit={t("invites.create")} onSave={async () => {
              setLink((await api<{ url: string }>("/invites", "POST", v)).url);
              set({ ...v, label: "" });
              loaded.load();
            }}>
              <Field label={t("invites.label")} hint={t("invites.labelHint")}>{(p) => <input {...p} required autoFocus maxLength={80} value={v.label} onChange={(e) => set({ ...v, label: e.target.value })} />}</Field>
              <Field label={t("invites.days")}>{(p) => <input {...p} type="number" required min={1} max={365} value={v.days || ""} onChange={(e) => set({ ...v, days: Number(e.target.value) })} />}</Field>
            </Form>
          )}
        </Sheet>
      )}
    </>
  );
}
