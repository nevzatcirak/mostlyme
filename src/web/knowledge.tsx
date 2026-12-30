import { useCallback, useEffect, useRef, useState } from "react";
import {
  CORE_ENTITY_TYPES, CORE_RELATIONS, MAX_DOCUMENT_BYTES, VISIBILITIES,
  type FactStatus, type Invite, type Knowledge, type KnowledgeFact, type Sharing, type Status, type Visibility,
} from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { useLocale, useT } from "./i18n.js";
import { Field, Form, Loaded, Notice, useAction, useLoad } from "./ui.js";

function useNames() {
  const t = useT();
  const words = (s: string) => s.replaceAll("_", " ");
  return {
    relation: (n: string) => ((CORE_RELATIONS as readonly string[]).includes(n) ? t(`relation.${n as (typeof CORE_RELATIONS)[number]}`) : words(n)),
    type: (n: string) => ((CORE_ENTITY_TYPES as readonly string[]).includes(n) ? t(`type.${n as (typeof CORE_ENTITY_TYPES)[number]}`) : words(n)),
  };
}

export function KnowledgePanel({ status }: { status: Status }) {
  const t = useT();
  const loaded = useLoad<Knowledge>("/knowledge");
  const reading = loaded.data?.sources.some((s) => s.status === "reading");
  const { setData } = loaded;
  // An older answer that arrives late must not replace a newer one.
  const asked = useRef(0), shown = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    const data = await api<Knowledge>("/knowledge");
    if (mine > shown.current) { shown.current = mine; setData(data); }
  }, [setData]);
  // Imports run in the background; keep looking until they are done.
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => void refresh().catch(() => {}), 2000);
    return () => clearInterval(timer);
  }, [reading, refresh]);
  return (
    <>
      <p className="lead">{t("knowledge.text")}</p>
      <Import status={status} refresh={refresh} />
      <Loaded of={loaded}>
        {(k) => (
          <>
            <Sources k={k} refresh={refresh} />
            <Proposals k={k} refresh={refresh} />
            {k.facts.length > 0 && <Facts facts={k.facts} refresh={refresh} />}
            <Entities k={k} refresh={refresh} />
          </>
        )}
      </Loaded>
    </>
  );
}

type Props = { k: Knowledge; refresh(): Promise<void> };

function Import({ status, refresh }: { status: Status; refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [text, setText] = useState("");
  const send = async (form: FormData) => {
    const res = await fetch("/api/knowledge/documents", { method: "POST", body: form }).catch(() => { throw new ApiError("network"); });
    if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? "internal");
    await refresh();
  };
  const upload = (file: File) => action.run(async () => {
    if (file.size > MAX_DOCUMENT_BYTES) throw new ApiError("document_too_large");
    const form = new FormData();
    form.set("file", file);
    await send(form);
  });
  return (
    <div className="card">
      <Field label={t("knowledge.file")} hint={t("knowledge.fileHint")}>
        {(p) => <input {...p} type="file" accept=".pdf,.txt,.md,.csv" disabled={action.busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} />}
      </Field>
      <details>
        <summary>{t("knowledge.write")}</summary>
        <form onSubmit={(e) => { e.preventDefault(); void action.run(async () => { const form = new FormData(); form.set("title", t("knowledge.note")); form.set("text", text); await send(form); setText(""); }); }}>
          <Field label={t("knowledge.writeLabel")} hint={t("knowledge.writeHint")}>
            {(p) => <textarea {...p} required disabled={action.busy} rows={4} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <div className="row"><button disabled={action.busy}>{t("knowledge.add")}</button></div>
        </form>
      </details>
      {status.githubApp && <div className="row"><button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api("/knowledge/repos", "POST"); await refresh(); })}>{t("knowledge.repos")}</button><small>{t("knowledge.reposHint")}</small></div>}
      <Notice code={action.error} />
    </div>
  );
}

function Sources({ k, refresh }: Props) {
  const t = useT();
  const action = useAction();
  if (!k.sources.length) return null;
  return (
    <>
      <h2>{t("knowledge.sources")}</h2>
      <Notice code={action.error} />
      <ul className="list">
        {k.sources.map((s) => (
          <li key={s.id}>
            <div>
              {s.url ? <a href={s.url}>{s.title}</a> : <strong>{s.title}</strong>}
              {s.status === "failed" ? <small className="mark bad" role="alert">{t(`error.${s.error ?? "internal"}`)}</small>
                : <small role="status" className={s.status === "reading" ? "mark wait" : "mark"}>{s.status === "reading" ? t("knowledge.reading") : `${t("knowledge.found", { count: s.found })}${s.dropped ? ` ${t("knowledge.dropped", { count: s.dropped })}` : ""}`}</small>}
            </div>
            <button type="button" className="quiet" disabled={action.busy} aria-label={t("knowledge.removeNamed", { title: s.title })}
              onClick={() => confirm(t("knowledge.removeConfirm", { title: s.title })) && void action.run(async () => { await api(`/knowledge/sources/${s.id}`, "DELETE"); await refresh(); })}>{t("knowledge.remove")}</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Proposals({ k, refresh }: Props) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  if (!k.proposals.length) return null;
  const decide = (p: Knowledge["proposals"][number], approved: boolean) => action.run(async () => { await api("/knowledge/types", "PUT", { ...p, approved }); await refresh(); });
  return (
    <div className="card">
      <h2>{t("knowledge.proposals")}</h2>
      <p>{t("knowledge.proposalsText")}</p>
      <Notice code={action.error} />
      <ul className="list">
        {k.proposals.map((p) => {
          const name = p.kind === "entity" ? names.type(p.name) : names.relation(p.name);
          return (
            <li key={p.kind + p.name}>
              <div><strong>{name}</strong><small>{t(p.kind === "entity" ? "knowledge.kindEntity" : "knowledge.kindRelation")}</small></div>
              <span className="row tight">
                <button type="button" disabled={action.busy} aria-label={`${t("knowledge.allow")}: ${name}`} onClick={() => decide(p, true)}>{t("knowledge.allow")}</button>
                <button type="button" className="quiet" disabled={action.busy} aria-label={`${t("knowledge.reject")}: ${name}`} onClick={() => decide(p, false)}>{t("knowledge.reject")}</button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Facts({ facts, refresh }: { facts: KnowledgeFact[]; refresh(): Promise<void> }) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const [tab, setTab] = useState<FactStatus>(facts.some((f) => f.status === "proposed") ? "proposed" : "approved");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [visibility, setVisibility] = useState<Visibility | "">("");
  const shown = facts.filter((f) => f.status === tab);
  const chosen = shown.filter((f) => picked.has(f.id)).map((f) => f.id);
  const pick = (next: ReadonlySet<string>) => { action.clear(); setPicked(next); };
  const toggle = (id: string) => { const next = new Set(picked); if (!next.delete(id)) next.add(id); pick(next); };
  const send = (body: object) => action.run(async () => { await api("/knowledge/review", "POST", { ids: chosen, ...body }); setPicked(new Set()); await refresh(); });
  return (
    <>
      <h2>{t("knowledge.facts")}</h2>
      <div className="tabs" role="group" aria-label={t("knowledge.facts")}>
        {(["proposed", "approved", "rejected"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={s === tab} onClick={() => { setTab(s); pick(new Set()); }}>{t(`knowledge.${s}`)} ({facts.filter((f) => f.status === s).length})</button>
        ))}
      </div>
      {shown.length === 0 ? <p>{t("knowledge.nothing")}</p> : (
        <>
          <form className="bar" onSubmit={(e) => { e.preventDefault(); void send({ decision: "approve", visibility }); }}>
            <label className="check"><input type="checkbox" checked={chosen.length === shown.length} onChange={() => pick(new Set(chosen.length === shown.length ? [] : shown.map((f) => f.id)))} /><span>{t("knowledge.selected", { count: chosen.length })}</span></label>
            <select aria-label={t("knowledge.who")} required value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
              <option value="" disabled>{t("knowledge.who")}</option>
              {VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}
            </select>
            <button className="primary" disabled={action.busy || !chosen.length}>{t(tab === "approved" ? "save" : "knowledge.approve")}</button>
            {tab !== "rejected" && <button type="button" className="quiet" disabled={action.busy || !chosen.length} onClick={() => send({ decision: "reject" })}>{t("knowledge.reject")}</button>}
          </form>
          <Notice code={action.error} />
          <ul className="list facts">
            {shown.map((f) => (
              <li key={f.id}>
                <label className="check">
                  <input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f.id)} />
                  <span>
                    <b>{f.subject}</b> {names.relation(f.relation)}{f.object && <> <b>{f.object}</b></>}{f.value && <>{f.object ? ", " : " "}{f.value}</>}
                    {(f.started || f.ended) && <> ({f.started ?? "…"} – {f.ended ?? "…"})</>}
                    {f.evidence.map((e, i) => <small key={i}>“{e.quote}” · {e.title}</small>)}
                    {f.status === "approved" && <small>{f.effective === f.visibility ? t("knowledge.seenBy", { who: t(`visibility.${f.visibility}`) })
                      : t("knowledge.limited", { chosen: t(`visibility.${f.visibility}`), who: t(`visibility.${f.effective}`) })}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Entities({ k, refresh }: Props) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const entities = k.entities.filter((e) => e.status === "approved" || e.owner);
  if (!entities.length) return null;
  const update = (id: string, body: object) => action.run(async () => { await api(`/knowledge/entities/${id}`, "PUT", body); await refresh(); });
  return (
    <details>
      <summary>{t("knowledge.entities")} ({entities.length})</summary>
      <p>{t("knowledge.entitiesText")}</p>
      <Notice code={action.error} />
      <ul className="list">
        {entities.map((e) => (
          <li key={e.id}>
            <div>
              <input aria-label={t("knowledge.rename", { name: e.name })} key={e.name} defaultValue={e.name} maxLength={200} required
                onBlur={(x) => { const name = x.target.value.trim(); if (name && name !== e.name) void update(e.id, { name }); }} />
              <small>{e.owner ? t("knowledge.you") : names.type(e.type)}</small>
            </div>
            {e.status === "approved" && (
              <select aria-label={t("knowledge.whoSees", { name: e.name })} value={e.visibility} disabled={action.busy} onChange={(x) => update(e.id, { visibility: x.target.value })}>
                {VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}
              </select>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function SharingPanel({ status, onSaved }: { status: Status; onSaved(): void }) {
  const loaded = useLoad<Sharing>("/settings/sharing");
  return <Loaded of={loaded}>{(value) => <SharingForm value={value} status={status} onSaved={(s) => { loaded.setData(s); onSaved(); }} />}</Loaded>;
}
function SharingForm({ value, status, onSaved }: { value: Sharing; status: Status; onSaved(s: Sharing): void }) {
  const t = useT();
  const action = useAction();
  const [v, set] = useState(value);
  const name = status.assistant.name.normalize("NFKD").replace(/[^\w-]+/g, "").toLowerCase() || "openwhoami";
  return (
    <>
      <Form action={action} onSave={async () => onSaved(await api<Sharing>("/settings/sharing", "PUT", v))}>
        <label className="check"><input type="checkbox" checked={v.chat} onChange={(e) => set({ ...v, chat: e.target.checked })} /><span>{t("sharing.chat")}<small>{t("sharing.chatHint")}</small></span></label>
        <label className="check"><input type="checkbox" checked={v.mcp} onChange={(e) => set({ ...v, mcp: e.target.checked })} /><span>{t("sharing.mcp")}<small>{t("sharing.mcpHint")}</small></span></label>
        <div className="pair">
          <Field label={t("sharing.contact")} hint={t("sharing.contactHint")}>{(p) => <input {...p} maxLength={200} value={v.contact} onChange={(e) => set({ ...v, contact: e.target.value })} />}</Field>
          <Field label={t("sharing.contactWho")}>
            {(p) => <select {...p} value={v.contactVisibility} onChange={(e) => set({ ...v, contactVisibility: e.target.value as Visibility })}>{VISIBILITIES.map((x) => <option key={x} value={x}>{t(`visibility.${x}`)}</option>)}</select>}
          </Field>
        </div>
      </Form>
      {value.chat && <Invites />}
      {value.mcp && (
        <div className="card">
          <h2>{t("sharing.connect")}</h2>
          <p>{t("sharing.address")}<code className="block">{location.origin}/mcp</code></p>
          <p>Claude Code<code className="block">claude mcp add --transport http {name} {location.origin}/mcp</code></p>
        </div>
      )}
    </>
  );
}

function Invites() {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<Invite[]>("/invites");
  const action = useAction();
  const [v, set] = useState({ label: "", days: 30 });
  const [link, setLink] = useState<string | null>(null);
  return (
    <div className="card">
      <h2>{t("invites.title")}</h2>
      <p>{t("invites.text")}</p>
      <Loaded of={loaded}>
        {(invites) => invites.length > 0 && (
          <ul className="list">
            {invites.map((i) => (
              <li key={i.id}>
                <div><strong>{i.label}</strong><small>{t("invites.until", { date: new Date(i.expiresAt).toLocaleDateString(locale) })} {t(i.lastUsedAt ? "invites.used" : "invites.unused")}</small></div>
                <button type="button" disabled={action.busy} aria-label={`${t("invites.withdraw")}: ${i.label}`} onClick={() => action.run(async () => { await api(`/invites/${i.id}`, "DELETE"); loaded.load(); })}>{t("invites.withdraw")}</button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      <Form action={action} submit={t("invites.create")} onSave={async () => {
        setLink((await api<{ url: string }>("/invites", "POST", v)).url);
        set({ ...v, label: "" });
        loaded.load();
      }}>
        <div className="pair">
          <Field label={t("invites.label")} hint={t("invites.labelHint")}>{(p) => <input {...p} required maxLength={80} value={v.label} onChange={(e) => set({ ...v, label: e.target.value })} />}</Field>
          <Field label={t("invites.days")}>{(p) => <input {...p} type="number" required min={1} max={365} value={v.days || ""} onChange={(e) => set({ ...v, days: Number(e.target.value) })} />}</Field>
        </div>
      </Form>
      {link && <p role="status">{t("invites.once")}<code className="block">{link}</code></p>}
    </div>
  );
}
