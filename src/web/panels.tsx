import { useContext, useEffect, useState } from "react";
import {
  AUDIT_PAGE, hasEditableUrl, LOCALES, MODEL_ROLES, PROVIDER_IDS, PROVIDERS, VISIBILITIES,
  type Assistant, type AuditEntry, type Installation, type Limits, type ModelRef, type Models, type ProviderId, type ProviderState, type Repo, type Rules, type Status, type Visibility,
} from "../shared/schema.js";
import { api, ApiError } from "./api.js";
import { LocaleContext, messages, useT } from "./i18n.js";
import { Field, Form, Loaded, Notice, useAction, useLoad } from "./ui.js";

type Next = { onDone?: () => void };

export function AssistantPanel({ onDone, onSaved }: Next & { onSaved?: (a: Assistant) => void }) {
  const loaded = useLoad<Assistant>("/settings/assistant");
  return <Loaded of={loaded}>{(value) => <AssistantForm value={value} onDone={onDone} onSaved={onSaved} />}</Loaded>;
}
function AssistantForm({ value, onDone, onSaved }: Next & { value: Assistant; onSaved?: (a: Assistant) => void }) {
  const t = useT();
  const { setLocale } = useContext(LocaleContext);
  const action = useAction();
  const [v, set] = useState(value);
  return (
    <Form action={action} submit={onDone && t("continue")} onSave={async () => { onSaved?.(await api<Assistant>("/settings/assistant", "PUT", v)); onDone?.(); }}>
      <Field label={t("assistant.name")} hint={t("assistant.nameHint")}>
        {(p) => <input {...p} required maxLength={40} value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}
      </Field>
      <Field label={t("assistant.locale")} hint={t("assistant.localeHint")}>
        {(p) => (
          <select {...p} value={v.locale} onChange={(e) => { const locale = e.target.value as Assistant["locale"]; set({ ...v, locale }); if (onDone) setLocale(locale); }}>
            {LOCALES.map((l) => <option key={l} value={l}>{messages[l].language}</option>)}
          </select>
        )}
      </Field>
      <Field label={t("assistant.tone")}>
        {(p) => (
          <select {...p} value={v.tone} onChange={(e) => set({ ...v, tone: e.target.value as Assistant["tone"] })}>
            {(["professional", "friendly", "playful"] as const).map((x) => <option key={x} value={x}>{t(`tone.${x}`)}</option>)}
          </select>
        )}
      </Field>
    </Form>
  );
}

export function ModelsPanel({ onDone }: Next) {
  const models = useLoad<Models>("/settings/models");
  const providers = useLoad<ProviderState[]>("/providers");
  return <Loaded of={models}>{(m) => <Loaded of={providers}>{(p) => <ModelsForm models={m} providers={p} setProviders={providers.setData} onDone={onDone} />}</Loaded>}</Loaded>;
}
function ModelsForm({ models, providers, setProviders, onDone }: Next & { models: Models; providers: ProviderState[]; setProviders(p: ProviderState[]): void }) {
  const t = useT();
  const action = useAction();
  const [v, set] = useState<Record<(typeof MODEL_ROLES)[number], ModelRef | null>>({ ...models, main: models.main ?? { provider: "anthropic", model: "" } });
  /** Connections with something typed in but not saved. */
  const [open, setOpen] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [known, setKnown] = useState<Partial<Record<ProviderId, string[]>>>({});
  const used = PROVIDER_IDS.filter((id) => MODEL_ROLES.some((r) => v[r]?.provider === id));
  const wrong = MODEL_ROLES.map((r) => v[r]).find((m) => m?.model && known[m.provider] && !known[m.provider]!.includes(m.model));
  return (
    <>
      <h3>{t("models.connections")}</h3>
      {used.map((id) => (
        <Connection key={id} state={providers.find((p) => p.id === id)!} onSaved={setProviders} onDirty={(dirty) => setOpen((o) => ({ ...o, [id]: dirty }))} onModels={(list) => setKnown((k) => ({ ...k, [id]: list }))} />
      ))}
      <Form action={action} submit={onDone && t("continue")} onSave={async () => {
        if (used.some((id) => open[id])) throw new ApiError("connection_unsaved");
        await api("/settings/models", "PUT", v);
        onDone?.();
      }}>
        {MODEL_ROLES.map((role) => (
          <fieldset key={role}>
            <legend>{t(`models.${role}`)} <small>{t(`models.${role}Hint`)}</small></legend>
            <div className="pair">
              <Field label={t("models.provider")}>
                {(p) => (
                  <select {...p} value={v[role]?.provider ?? ""} onChange={(e) => set({ ...v, [role]: e.target.value ? { provider: e.target.value as ProviderId, model: "" } : null })}>
                    {role !== "main" && <option value="">{t("models.none")}</option>}
                    {PROVIDER_IDS.map((id) => <option key={id} value={id}>{PROVIDERS[id].label}</option>)}
                  </select>
                )}
              </Field>
              {v[role] && (
                <Field label={t("models.model")}>
                  {(p) => (
                    <>
                      <input {...p} required maxLength={200} autoComplete="off" spellCheck={false} list={`${p.id}-l`} value={v[role]!.model}
                        onChange={(e) => set({ ...v, [role]: { ...v[role]!, model: e.target.value.trim() } })} />
                      <datalist id={`${p.id}-l`}>{known[v[role]!.provider]?.map((m) => <option key={m} value={m} />)}</datalist>
                    </>
                  )}
                </Field>
              )}
            </div>
          </fieldset>
        ))}
        {wrong && <Notice>{t("models.unknownModel", { provider: PROVIDERS[wrong.provider].label, model: wrong.model })}</Notice>}
      </Form>
    </>
  );
}
function Connection({ state, onSaved, onDirty, onModels }: { state: ProviderState; onSaved(p: ProviderState[]): void; onDirty(dirty: boolean): void; onModels(list: string[]): void }) {
  const t = useT();
  const action = useAction();
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(state.baseUrl);
  const [count, setCount] = useState(0);
  const editable = hasEditableUrl(state.id);
  const dirty = !!key || (editable && baseUrl !== state.baseUrl);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty]);
  const test = async () => {
    if (dirty) {
      const saved = await api<ProviderState[]>(`/providers/${state.id}`, "PUT", { ...(editable && { baseUrl }), ...(key && { apiKey: key }) });
      onSaved(saved);
      // The server may tidy the address, for example drop a slash at the end. Keep what was typed meanwhile.
      const stored = saved.find((p) => p.id === state.id)!.baseUrl;
      setBaseUrl((now) => (now === baseUrl ? stored : now));
      setKey((now) => (now === key ? "" : now));
    }
    const list = await api<string[]>(`/providers/${state.id}/models`);
    setCount(list.length);
    onModels(list);
  };
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void action.run(test); }}>
      <h4>{PROVIDERS[state.id].label}</h4>
      {editable && (
        <Field label={t("models.address")} hint={t("models.addressHint")}>
          {(p) => <input {...p} type="url" required placeholder="https://…/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />}
        </Field>
      )}
      <Field label={t("models.key")} hint={state.hasKey ? t("models.keySaved") : undefined}>
        {(p) => <input {...p} type="password" autoComplete="off" required={PROVIDERS[state.id].needsKey && !state.hasKey} value={key} onChange={(e) => setKey(e.target.value)} />}
      </Field>
      <Notice code={action.error}>{action.done && count > 0 ? t("models.testOk", { count }) : null}</Notice>
      <div className="row">
        <button disabled={action.busy}>{t("models.test")}</button>
        {state.hasKey && <button type="button" className="quiet" disabled={action.busy} onClick={() => { setCount(0); void action.run(async () => onSaved(await api(`/providers/${state.id}`, "PUT", { apiKey: null }))); }}>{t("models.keyRemove")}</button>}
      </div>
    </form>
  );
}

export function LimitsPanel({ onDone }: Next) {
  const limits = useLoad<Limits>("/settings/limits");
  const rules = useLoad<Rules>("/settings/rules");
  return <Loaded of={limits}>{(l) => <Loaded of={rules}>{(r) => <LimitsForm limits={l} rules={r} onDone={onDone} />}</Loaded>}</Loaded>;
}
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
function LimitsForm({ limits, rules, onDone }: Next & { limits: Limits; rules: Rules }) {
  const t = useT();
  const action = useAction();
  const [l, setL] = useState(limits);
  const [r, setR] = useState({ allowed: rules.allowedTopics.join("\n"), blocked: rules.blockedTopics.join("\n"), instructions: rules.instructions });
  const number = (key: keyof Limits, label: string, hint: string | undefined, min: number, max: number) => (
    <Field label={label} hint={hint}>
      {(p) => <input {...p} type="number" required min={min} max={max} value={Number.isNaN(l[key]) ? "" : l[key]} onChange={(e) => setL({ ...l, [key]: e.target.valueAsNumber })} />}
    </Field>
  );
  const area = (key: keyof typeof r, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(p) => <textarea {...p} rows={3} maxLength={2000} value={r[key]} onChange={(e) => setR({ ...r, [key]: e.target.value })} />}</Field>
  );
  return (
    <Form action={action} submit={onDone && t("continue")} onSave={async () => {
      await api("/settings/limits", "PUT", l);
      await api("/settings/rules", "PUT", { allowedTopics: lines(r.allowed), blockedTopics: lines(r.blocked), instructions: r.instructions });
      onDone?.();
    }}>
      {number("dailyTokens", t("limits.dailyTokens"), t("limits.dailyTokensHint"), 1000, 1_000_000_000)}
      <div className="pair">
        {number("dailyMessagesPerVisitor", t("limits.dailyMessages"), undefined, 1, 10_000)}
        {number("modelCallsPerTurn", t("limits.modelCalls"), t("limits.modelCallsHint"), 1, 25)}
      </div>
      {area("allowed", t("rules.allowed"), t("rules.allowedHint"))}
      {area("blocked", t("rules.blocked"), t("rules.blockedHint"))}
      {area("instructions", t("rules.instructions"))}
    </Form>
  );
}

/** Hands the manifest to GitHub, which asks the owner to confirm. */
export function CreateGitHubApp() {
  const t = useT();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const create = () => action.run(async () => {
    const { action: url, manifest } = await api<{ action: string; manifest: string }>("/setup/github/manifest", "POST", { open });
    const form = Object.assign(document.createElement("form"), { method: "post", action: url });
    form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "manifest", value: manifest }));
    document.body.append(form);
    form.submit();
  });
  return (
    <>
      <p>{t("signin.createAppText")}</p>
      <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /><span>{t("signin.open")}<small>{t("signin.openHint")}</small></span></label>
      <Notice code={action.error} />
      <button className="primary" type="button" disabled={action.busy} onClick={create}>{t("signin.createApp")}</button>
    </>
  );
}

export function ReposPanel({ status }: { status: Status }) {
  const t = useT();
  if (!status.githubApp) return <><p>{t("repos.connect")}</p><CreateGitHubApp /></>;
  return <><p className="lead">{t("repos.text")}</p><RepoList slug={status.githubApp.slug} /></>;
}
type RepoData = { installations: Installation[]; repos: Repo[] };
function RepoList({ slug }: { slug: string }) {
  const t = useT();
  const loaded = useLoad<RepoData>("/repos");
  const action = useAction();
  const { run } = action, { setData } = loaded;
  // Coming back from GitHub: pick up the new choice without another click.
  useEffect(() => { if (new URLSearchParams(location.search).has("installed")) void run(async () => { setData(await api("/repos/sync", "POST")); history.replaceState(null, "", location.pathname + location.hash); }); }, [run, setData]);
  const trust = (i: Installation) => action.run(async () => loaded.setData(await api(`/installations/${i.id}`, "PUT", { trusted: !i.trusted })));
  const setVisibility = (repo: Repo, visibility: Visibility) => action.run(async () => {
    await api(`/repos/${repo.id}`, "PUT", { visibility });
    loaded.setData((d) => d && { ...d, repos: d.repos.map((r) => (r.id === repo.id ? { ...r, visibility } : r)) });
  });
  return (
    <>
      <div className="row">
        <a className="button" href={`https://github.com/apps/${slug}/installations/new`}>{t("repos.install")}</a>
        <button type="button" disabled={action.busy} onClick={() => action.run(async () => loaded.setData(await api("/repos/sync", "POST")))}>{t("repos.refresh")}</button>
      </div>
      <Notice code={action.error} />
      <Loaded of={loaded}>
        {({ installations, repos }) => (
          <>
            {installations.filter((i) => !i.trusted).map((i) => (
              <div className="card" key={i.id}><p>{t("repos.untrusted", { account: i.account })}</p><button type="button" disabled={action.busy} onClick={() => trust(i)}>{t("repos.trust", { account: i.account })}</button></div>
            ))}
            {repos.length === 0 ? <p>{t("repos.empty")}</p> : (
              <ul className="list">
                {repos.map((r) => (
                  <li key={r.id}>
                    <div><a href={r.url}>{r.fullName}</a>{r.private && <span className="tag">{t("repos.private")}</span>}{r.description && <small>{r.description}</small>}</div>
                    <select aria-label={t("repos.visibility", { repo: r.fullName })} value={r.visibility} disabled={action.busy} onChange={(e) => setVisibility(r, e.target.value as Visibility)}>
                      {VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            )}
            {installations.filter((i) => i.trusted && !i.owner).map((i) => <button key={i.id} type="button" className="quiet" disabled={action.busy} onClick={() => trust(i)}>{t("repos.untrust", { account: i.account })}</button>)}
          </>
        )}
      </Loaded>
    </>
  );
}

export function AuditPanel() {
  const t = useT();
  const { locale } = useContext(LocaleContext);
  const loaded = useLoad<AuditEntry[]>("/audit");
  const [atEnd, setAtEnd] = useState(false);
  const action = useAction();
  const describe = (e: AuditEntry) => {
    const d = { ...e.detail };
    if (typeof d.visibility === "string") d.visibility = t(`visibility.${d.visibility as Visibility}`);
    if (typeof d.provider === "string" && d.provider in PROVIDERS) d.provider = PROVIDERS[d.provider as ProviderId].label;
    if (typeof d.section === "string") d.section = { assistant: t("nav.assistant"), models: t("nav.models"), limits: t("nav.limits"), rules: t("nav.limits"), sharing: t("nav.sharing"), onboarding: t("steps.label") }[d.section] ?? d.section;
    return t(`audit.${e.action}`, d);
  };
  return (
    <>
      <p>{t("audit.text")}</p>
      <Loaded of={loaded}>
        {(entries) => (
          <>
            <ul className="list">{entries.map((e) => (
              <li key={e.id}><div><strong>{e.actor}</strong><span>{describe(e)}</span></div><time dateTime={e.at}>{new Date(e.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</time></li>
            ))}</ul>
            <Notice code={action.error} />
            {!atEnd && entries.length >= AUDIT_PAGE && (
              <button type="button" disabled={action.busy} onClick={() => action.run(async () => { const older = await api<AuditEntry[]>(`/audit?before=${entries.at(-1)!.id}`); setAtEnd(older.length < AUDIT_PAGE); loaded.setData([...entries, ...older]); })}>{t("audit.more")}</button>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
