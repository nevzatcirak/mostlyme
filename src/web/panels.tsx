import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AUDIT_PAGE, hasEditableUrl, LOCALES, MODEL_ROLES, PROVIDER_IDS, PROVIDERS, VISIBILITIES,
  type Assistant, type AuditEntry, type Installation, type Limits, type ModelRef, type Models, type ProviderId, type ProviderState, type Repo, type Rules, type Status, type Visibility, MAX_ASSISTANT_NAME, suggestedName,
} from "../shared/schema.js";
import { api } from "./api.js";
import { LocaleContext, messages, useT, type Key } from "./i18n.js";
import { Field, Form, Loaded, Notice, Sheet, useAction, useLoad } from "./ui.js";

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
  // During setup the name follows the person, until one is typed.
  const [suggest, setSuggest] = useState(!!onDone && value.name === suggestedName(value.person));
  return (
    <Form action={action} submit={onDone && t("continue")} onSave={async () => { onSaved?.(await api<Assistant>("/settings/assistant", "PUT", v)); onDone?.(); }}>
      <Field label={t("assistant.person")} hint={t("assistant.personHint")}>
        {(p) => <input {...p} maxLength={80} autoComplete="name" value={v.person} onChange={(e) => { const person = e.target.value; set({ ...v, person, ...(suggest && { name: suggestedName(person) }) }); }} />}
      </Field>
      <Field label={t("assistant.name")} hint={t("assistant.nameHint")}>
        {(p) => <input {...p} required maxLength={MAX_ASSISTANT_NAME} value={v.name} onChange={(e) => { setSuggest(false); set({ ...v, name: e.target.value }); }} />}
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

type Connected = { models: Models; providers: ProviderState[] };
function useModels() {
  const models = useLoad<Models>("/settings/models"), providers = useLoad<ProviderState[]>("/providers");
  const show = (draw: (x: Connected) => ReactNode) => <Loaded of={models}>{(m) => <Loaded of={providers}>{(p) => draw({ models: m, providers: p })}</Loaded>}</Loaded>;
  return { show, setModels: models.setData, setProviders: providers.setData };
}

/** The one model that is needed to start. */
export function MainModelPanel({ onDone }: Next) {
  const { show, setModels, setProviders } = useModels();
  return show((x) => <RoleForm {...x} role="main" submit="continue" setProviders={setProviders} onSaved={(m) => { setModels(m); onDone?.(); }} />);
}

export function ModelsPanel() {
  const t = useT();
  const { show, setModels, setProviders } = useModels();
  const [role, setRole] = useState<Role | null>(null);
  return show((x) => (
    <>
      <ul className="list">
        {MODEL_ROLES.map((r) => {
          const ref = x.models[r];
          return (
            <li key={r}>
              <div><strong>{t(`models.${r}`)}</strong><small>{ref ? `${PROVIDERS[ref.provider].label}: ${ref.model}` : t(`models.${r}Hint`)}</small></div>
              <button type="button" aria-label={`${t(ref ? "change" : "choose")}: ${t(`models.${r}`)}`} onClick={() => setRole(r)}>{t(ref ? "change" : "choose")}</button>
            </li>
          );
        })}
      </ul>
      {role && <Sheet title={t(`models.${role}`)} onClose={() => setRole(null)}><RoleForm {...x} role={role} setProviders={setProviders} onSaved={(m) => { setModels(m); setRole(null); }} /></Sheet>}
    </>
  ));
}

type Role = (typeof MODEL_ROLES)[number];
/** One model from start to end: who runs it, how to reach them, and which one. */
function RoleForm({ models, providers, role, submit, setProviders, onSaved }: Connected & { role: Role; submit?: Key; setProviders(p: ProviderState[]): void; onSaved(m: Models): void }) {
  const t = useT();
  const action = useAction(), connect = useAction();
  const current = models[role];
  const [id, setId] = useState<ProviderId>(current?.provider ?? models.main?.provider ?? "anthropic");
  const [model, setModel] = useState(current?.model ?? "");
  const state = providers.find((p) => p.id === id)!;
  const [address, setAddress] = useState(state.baseUrl);
  const [key, setKey] = useState("");
  /** What the provider offers. Null until it answered. */
  const [known, setKnown] = useState<string[] | null>(null);
  /** A name the provider does not list, saved only when asked for twice. */
  const [doubted, setDoubted] = useState<string | null>(null);
  const editable = hasEditableUrl(id);
  const dirty = !!key || (editable && address !== state.baseUrl);
  const ready = !dirty && !!state.baseUrl && (state.hasKey || !PROVIDERS[id].needsKey);
  const { run } = connect;
  const latest = useRef(id);
  latest.current = id;

  // A connection that was saved before can offer its models at once.
  useEffect(() => {
    if (!ready || known) return;
    void run(async () => { const list = await api<string[]>(`/providers/${id}/models`); if (latest.current === id) setKnown(list); });
  }, [id]);

  const link = async () => {
    if (dirty) {
      const saved = await api<ProviderState[]>(`/providers/${id}`, "PUT", { ...(editable && { baseUrl: address }), ...(key && { apiKey: key }) });
      setProviders(saved);
      // The server may tidy the address, for example drop a slash at the end. Keep what was typed meanwhile.
      const stored = saved.find((p) => p.id === id)!.baseUrl;
      setAddress((now) => (now === address ? stored : now));
      setKey((now) => (now === key ? "" : now));
    }
    const list = await api<string[]>(`/providers/${id}/models`);
    setKnown(list);
    return list;
  };
  const choose = (next: ProviderId) => {
    setId(next); setModel(next === current?.provider ? current.model : ""); setAddress(providers.find((p) => p.id === next)!.baseUrl);
    setKey(""); setKnown(null); setDoubted(null); action.clear(); connect.clear();
  };
  const store = async (ref: ModelRef | null) => onSaved(await api<Models>("/settings/models", "PUT", { ...models, [role]: ref }));
  return (
    <Form action={action} submit={t(submit ?? "save")} onSave={async () => {
      connect.clear();
      const list = known && !dirty ? known : await link();
      if (list.length && !list.includes(model) && doubted !== model) return setDoubted(model);
      await store({ provider: id, model });
    }} extra={role !== "main" && current && <button type="button" className="quiet" disabled={action.busy} onClick={() => action.run(() => store(null))}>{t("models.off")}</button>}>
      <Field label={t("models.provider")}>
        {(p) => <select {...p} value={id} onChange={(e) => choose(e.target.value as ProviderId)}>{PROVIDER_IDS.map((x) => <option key={x} value={x}>{PROVIDERS[x].label}</option>)}</select>}
      </Field>
      {editable && <Field label={t("models.address")} hint={state.hasKey ? t("models.addressHint") : undefined}>{(p) => <input {...p} type="url" required value={address} placeholder="https://" onChange={(e) => setAddress(e.target.value)} />}</Field>}
      {id !== "ollama" && (
        <Field label={t("models.key")} hint={state.hasKey ? t("models.keySaved") : undefined}>
          {(p) => <input {...p} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />}
        </Field>
      )}
      <Notice code={connect.error}>{known ? t("models.testOk", { count: known.length }) : null}</Notice>
      <div className="row">
        {(dirty || !known) && <button type="button" disabled={connect.busy || action.busy || (editable && !address)} onClick={() => run(link)}>{t("models.test")}</button>}
        {state.hasKey && <button type="button" className="quiet" disabled={connect.busy || action.busy} onClick={() => run(async () => { setProviders(await api(`/providers/${id}`, "PUT", { apiKey: null })); setKnown(null); })}>{t("models.keyRemove")}</button>}
      </div>
      <Field label={t("models.model")}>
        {(p) => <><input {...p} required maxLength={200} autoComplete="off" spellCheck={false} list={`${p.id}-l`} value={model} onChange={(e) => setModel(e.target.value.trim())} /><datalist id={`${p.id}-l`}>{known?.map((m) => <option key={m} value={m} />)}</datalist></>}
      </Field>
      {doubted && doubted === model && <Notice>{t("models.unknownModel", { provider: PROVIDERS[id].label, model })}</Notice>}
    </Form>
  );
}

/** Limits and rules. Setup shows both; the dashboard shows them one at a time. */
export function LimitsPanel({ onDone, only }: Next & { only?: "limits" | "rules" }) {
  const limits = useLoad<Limits>("/settings/limits");
  const rules = useLoad<Rules>("/settings/rules");
  return <Loaded of={limits}>{(l) => <Loaded of={rules}>{(r) => <LimitsForm limits={l} rules={r} only={only} onDone={onDone} />}</Loaded>}</Loaded>;
}
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
/** What we suggest keeping private, written in the owner's language. It follows the special categories of the GDPR and the KVKK, and adds what people usually want to keep to themselves. */
function useSuggestion() {
  const t = useT();
  return { allowed: t("rules.suggest.allowed"), blocked: t("rules.suggest.blocked"), instructions: t("rules.suggest.instructions") };
}
function LimitsForm({ limits, rules, only, onDone }: Next & { only?: "limits" | "rules"; limits: Limits; rules: Rules }) {
  const t = useT();
  const action = useAction();
  const [l, setL] = useState(limits);
  const suggestion = useSuggestion();
  const saved = { allowed: rules.allowedTopics.join("\n"), blocked: rules.blockedTopics.join("\n"), instructions: rules.instructions };
  // Setup starts from the suggestion, never from empty fields. What the owner wrote stays.
  const [r, setR] = useState(onDone && !Object.values(saved).some(Boolean) ? suggestion : saved);
  const missing = lines(suggestion.blocked).filter((x) => !lines(r.blocked).includes(x));
  const suggest = () => setR({ allowed: r.allowed || suggestion.allowed, blocked: [...lines(r.blocked), ...missing].slice(0, 30).join("\n"), instructions: r.instructions || suggestion.instructions });
  const number = (key: keyof Limits, label: string, hint: string | undefined, min: number, max: number) => (
    <Field label={label} hint={hint}>
      {(p) => <input {...p} type="number" required min={min} max={max} value={Number.isNaN(l[key]) ? "" : l[key]} onChange={(e) => setL({ ...l, [key]: e.target.valueAsNumber })} />}
    </Field>
  );
  const area = (key: keyof typeof r, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(p) => <textarea {...p} rows={Math.min(12, Math.max(3, r[key].split("\n").length + 1))} maxLength={2000} value={r[key]} onChange={(e) => setR({ ...r, [key]: e.target.value })} />}</Field>
  );
  return (
    <Form action={action} submit={onDone && t("continue")} onSave={async () => {
      if (only !== "rules") await api("/settings/limits", "PUT", l);
      if (only !== "limits") await api("/settings/rules", "PUT", { allowedTopics: lines(r.allowed), blockedTopics: lines(r.blocked), instructions: r.instructions });
      onDone?.();
    }}>
      {only !== "rules" && <>
      {number("dailyTokens", t("limits.dailyTokens"), t("limits.dailyTokensHint"), 1000, 1_000_000_000)}
      <div className="pair">
        {number("dailyMessagesPerVisitor", t("limits.dailyMessages"), undefined, 1, 10_000)}
        {number("modelCallsPerTurn", t("limits.modelCalls"), t("limits.modelCallsHint"), 1, 25)}
      </div>
      </>}
      {only !== "limits" && <>
      {onDone ? <p>{t("rules.suggested")}</p>
        : missing.length > 0 && <div className="option"><div><strong>{t("rules.suggestion")}</strong><small>{t("rules.suggestionHint")}</small></div><button type="button" onClick={suggest}>{t("rules.addSuggestion")}</button></div>}
      {area("allowed", t("rules.allowed"), t("rules.allowedHint"))}
      {area("blocked", t("rules.blocked"), t("rules.blockedHint"))}
      {area("instructions", t("rules.instructions"))}
      </>}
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
  return <RepoList slug={status.githubApp.slug} />;
}
type RepoData = { installations: Installation[]; repos: Repo[]; slug: string | null };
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
        <a className="button" href={`https://github.com/apps/${loaded.data?.slug ?? slug}/installations/new`}>{t("repos.install")}</a>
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
    if (typeof d.section === "string") d.section = { assistant: t("nav.assistant"), models: t("nav.models"), limits: t("nav.limits"), rules: t("nav.rules"), sharing: t("nav.sharing"), refresh: t("feeds.title"), onboarding: t("steps.label") }[d.section] ?? d.section;
    return t(`audit.${e.action}`, d);
  };
  return (
    <>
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
