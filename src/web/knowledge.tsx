import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  MAX_DOCUMENT_BYTES, VISIBILITIES,
  type FactStatus, type Feed, type Knowledge, type KnowledgeEntity, type KnowledgeFact, type ProfileLink, type RefreshPlan, type Status, type Visibility,
} from "../shared/schema.js";
import { finder } from "../shared/find.js";
import { instagramAccount, mediumAccount, readLink } from "../shared/links.js";
import { api, ApiError } from "./api.js";
import { period } from "./dates.js";
import { useLocale, useT } from "./i18n.js";
import { Icon } from "./icons.js";
import { icon } from "./hub.js";
import { KnowledgeMap, typesFor } from "./map.js";
import { useNames } from "./names.js";
import { Field, Form, Loaded, Notice, Sheet, useAction, useLoad, Views } from "./ui.js";

const VIEWS = ["names", "review", "map", "approved", "rejected", "sources", "links"] as const;

export function KnowledgePage({ status, view, focus }: { status: Status; view?: string; focus?: string }) {
  const t = useT();
  const loaded = useLoad<Knowledge>("/knowledge");
  const reading = loaded.data?.sources.some((s) => s.status === "reading");
  const { setData } = loaded;
  const [adding, setAdding] = useState(false);
  // Kept while the owner moves between the lists.
  const [search, setSearch] = useState<Search>({ text: "", who: "" });
  // An older answer that arrives late must not replace a newer one.
  const asked = useRef(0), shown = useRef(0), fallback = useRef<"names" | "review" | null>(null);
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
  // The sources show how far the reading is.
  const added = async (view = "sources") => { await refresh(); setAdding(false); location.hash = `#knowledge/${view}`; };
  return (
    <>
      <div className="head"><h1>{t("nav.knowledge")}</h1>{!!(loaded.data?.sources.length || loaded.data?.links.length) && <button type="button" className="primary" onClick={() => setAdding(true)}><Icon name="plus" />{t("knowledge.addTitle")}</button>}</div>
      <Loaded of={loaded}>
        {(k) => {
          if (!k.sources.length && !k.facts.length && !k.links.length) return <><p className="lead">{t("knowledge.text")}</p><Import status={status} onAdded={added} /></>;
          // The names are the overview. Until there are some, the first thing to do is to review.
          if (!fallback.current) fallback.current = k.entities.some((e) => e.status === "approved" && !e.owner) ? "names" : "review";
          const at = VIEWS.find((x) => x === view) ?? fallback.current;
          const count = (s: FactStatus) => k.facts.filter((f) => f.status === s).length;
          const props = { k, refresh };
          return (
            <Views label={t("nav.knowledge")} at={at} items={[
              { id: "names", label: t("knowledge.entities"), href: "#knowledge/names" },
              { id: "review", label: t("knowledge.proposed"), href: "#knowledge/review", count: count("proposed") },
              { id: "map", label: t("map.title"), href: "#knowledge/map" },
              { id: "approved", label: t("knowledge.approved"), href: "#knowledge/approved", count: count("approved") },
              { id: "rejected", label: t("knowledge.rejected"), href: "#knowledge/rejected", count: count("rejected") },
              { id: "sources", label: t("knowledge.sources"), href: "#knowledge/sources", count: k.sources.length },
              { id: "links", label: t("links.title"), href: "#knowledge/links", count: k.links.length },
            ]}>
              {reading && at !== "sources" && <p role="status" className="mark wait">{t("knowledge.reading")}</p>}
              {at === "sources" ? <Sources {...props} /> : at === "links" ? <LinkList {...props} />
                : at === "names" ? <Entities {...props} /> : at === "map" ? <KnowledgeMap k={k} focus={focus} refresh={refresh} />
                : <>{at !== "approved" && <Proposals {...props} rejected={at === "rejected"} />}<Facts key={at} status={at === "review" ? "proposed" : at} facts={k.facts} owner={k.entities.find((e) => e.owner)?.id} refresh={refresh} search={search} onSearch={setSearch} /></>}
            </Views>
          );
        }}
      </Loaded>
      {adding && <Sheet title={t("knowledge.addTitle")} onClose={() => setAdding(false)}><Import status={status} onAdded={added} /></Sheet>}
    </>
  );
}

type Props = { k: Knowledge; refresh(): Promise<void> };
type Search = { text: string; who: Visibility | "" };
const LISTS = { proposed: "review", approved: "approved", rejected: "rejected" } as const satisfies Record<FactStatus, string>;

/** One box for everything: a file, an address, or a few words. What it is shows from what was put in. */
function Import({ status, onAdded }: { status: Status; onAdded(view?: string): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [visibility, setVisibility] = useState<Visibility | "">("");
  const [articles, setArticles] = useState(true);
  const said = text.trim(), link = readLink(said), medium = !!mediumAccount(said);
  // One word with a dot in it is meant as an address, also when it is not a complete one.
  const address = !!link || /^\S+\.[^\s.]\S*$/.test(said);
  const send = async (form: FormData) => {
    const res = await fetch("/api/knowledge/documents", { method: "POST", body: form }).catch(() => { throw new ApiError("network"); });
    if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? "internal");
    await onAdded();
  };
  const upload = (file?: File) => file && !action.busy && void action.run(async () => {
    if (file.size > MAX_DOCUMENT_BYTES) throw new ApiError("document_too_large");
    const form = new FormData();
    form.set("file", file);
    await send(form);
  });
  const add = () => void action.run(async () => {
    if (address) {
      if (!link) throw new ApiError("link_invalid");
      const { reading } = await api<{ reading: number }>("/knowledge/links", "POST", { address: said, visibility, articles: medium && articles });
      return onAdded(reading ? "sources" : "links");
    }
    const form = new FormData();
    form.set("title", t("knowledge.note"));
    form.set("text", said);
    await send(form);
  });
  return (
    <form className="import" onSubmit={(e) => { e.preventDefault(); add(); }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files[0]); }}>
      <div className={over ? "composer over" : "composer"}>
        <textarea aria-label={t("add.box")} aria-describedby={link ? undefined : "add-hint"} placeholder={t("add.placeholder")} rows={address ? 2 : 5} maxLength={20000} autoCapitalize={address ? "none" : undefined} disabled={action.busy} value={text}
          onChange={(e) => { setText(e.target.value); action.clear(); }} onKeyDown={(e) => { if (address && e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} />
        <div className="composer-bar">
          <label className="button file"><Icon name="clip" />{t("add.file")}<input type="file" className="unseen" accept=".pdf,.txt,.md,.csv" disabled={action.busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; upload(file); }} /></label>
          <button className="primary" disabled={action.busy || !said}>{t(action.busy ? "add.busy" : "knowledge.add")}</button>
        </div>
      </div>
      <Notice code={action.error} />
      {link ? <div className="found">
        <p><b>{link.site}</b> {t("links.is")}</p>
        <Field label={t("links.who")}>{(p) => <select {...p} required disabled={action.busy} value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
          <option value="" disabled>{t("add.choose")}</option>
          {VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}
        </select>}</Field>
        {medium && <label className="check"><input type="checkbox" checked={articles} disabled={action.busy} onChange={(e) => setArticles(e.target.checked)} /><span>{t("links.articles")}<small>{t("links.articlesHint")}</small></span></label>}
      </div> : <small id="add-hint">{t("add.hint")}</small>}
      {status.githubApp && !said && <ul className="items more"><Row mark={<Icon name="code" />} title={t("knowledge.repos")} note={t("knowledge.reposHint")} disabled={action.busy} onOpen={() => action.run(async () => { await api("/knowledge/repos", "POST"); await onAdded(); })} /></ul>}
    </form>
  );
}

/** A short line for one thing. Everything that can be done with it opens beside it. */
function Row({ mark, title, note, side, disabled, onOpen }: { mark?: ReactNode; title: string; note?: string; side?: string; /** Given for a row that does something at once instead of opening a panel. */ disabled?: boolean; onOpen(): void }) {
  return (
    <li><button type="button" className="item" aria-haspopup={disabled === undefined ? "dialog" : undefined} disabled={disabled} onClick={onOpen}>
      {mark}<span className="item-name"><b>{title}</b>{note && <small>{note}</small>}</span>{side && <span className="item-side">{side}</span>}<Icon name="chevron" />
    </button></li>
  );
}

const Who = ({ value, disabled, onChange }: { value: Visibility; disabled: boolean; onChange(v: Visibility): void }) => {
  const t = useT();
  return <Field label={t("links.who")}>{(p) => <select {...p} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Visibility)}>{VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}</select>}</Field>;
};

const short = (url: string) => url.replace(/^https:\/\/(www\.)?/, "");

function LinkList({ k, refresh }: Props) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const shown = k.links.find((l) => l.id === open);
  if (!k.links.length) return <p className="empty">{t("links.empty")}</p>;
  return (
    <>
      <p className="lead">{t("links.text")}</p>
      <ul className="items">{k.links.map((l) => <Row key={l.id} mark={<span className="avatar" aria-hidden="true">{[...l.site][0]!.toLocaleUpperCase()}</span>} title={l.site} note={short(l.url) === l.site ? undefined : short(l.url)} side={t(`visibility.${l.visibility}`)} onOpen={() => setOpen(l.id)} />)}</ul>
      {shown && <Sheet title={shown.site} onClose={() => setOpen(null)}><LinkDetails link={shown} refresh={refresh} /></Sheet>}
    </>
  );
}

function LinkDetails({ link: l, refresh }: { link: ProfileLink; refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [nothing, setNothing] = useState(false), [connecting, setConnecting] = useState(false);
  const act = (work: () => Promise<unknown>) => { setNothing(false); return action.run(async () => { await work(); await refresh(); }); };
  if (connecting && !l.account) return <><p><button type="button" className="quiet back" onClick={() => setConnecting(false)}>← {t("links.back")}</button></p><Connect link={l} refresh={refresh} /></>;
  return (
    <>
      <p><a href={l.url} target="_blank" rel="noreferrer">{short(l.url)}</a></p>
      <Notice code={action.error}>{nothing ? t("links.noNew") : null}</Notice>
      {l.account ? <Account link={l} refresh={refresh} /> : <Who value={l.visibility} disabled={action.busy} onChange={(visibility) => act(() => api(`/knowledge/links/${l.id}`, "PUT", { visibility }))} />}
      {mediumAccount(l.url) && <div className="option"><div><strong>{t("links.read")}</strong><small>{t("links.articlesHint")}</small></div><button type="button" aria-label={t("links.read")} disabled={action.busy} onClick={() => act(async () => {
        const { reading } = await api<{ reading: number }>(`/knowledge/links/${l.id}/articles`, "POST");
        if (reading) location.hash = "#knowledge/sources"; else setNothing(true);
      })}>{t("knowledge.read")}</button></div>}
      {instagramAccount(l.url) && !l.account && <div className="option"><div><strong>{t("account.offer")}</strong><small>{t("account.offerHint")}</small></div><button type="button" onClick={() => setConnecting(true)}>{t("account.connect")}</button></div>}
      <p className="end"><button type="button" className="danger" disabled={action.busy} onClick={() => confirm(t("links.removeConfirm", { site: l.site })) && void act(() => api(`/knowledge/links/${l.id}`, "DELETE"))}><Icon name="trash" />{t("links.remove")}</button></p>
    </>
  );
}

const GUIDE = "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started";
function Connect({ link, refresh }: { link: ProfileLink; refresh(): Promise<void> }) {
  const t = useT();
  const action = useAction();
  const [token, setToken] = useState("");
  return (
    <Form action={action} submit={t(action.busy ? "account.reading" : "account.connect")} onSave={async () => {
      // Connected even when the first reading fails, and then the details say why.
      try { await api(`/knowledge/links/${link.id}/account`, "PUT", { token }); } finally { await refresh(); }
    }}>
      <p>{t("account.text")}</p>
      <ol className="how">{(["one", "two", "three"] as const).map((n) => <li key={n}>{t(`account.step.${n}`)}</li>)}</ol>
      <p><a href={GUIDE} target="_blank" rel="noreferrer">{t("account.guide")}</a></p>
      <Field label={t("account.token")} hint={t("account.tokenHint")}>
        {(p) => <input {...p} type="password" required minLength={20} maxLength={1000} autoComplete="off" disabled={action.busy} value={token} onChange={(e) => setToken(e.target.value)} />}
      </Field>
    </Form>
  );
}

/** One account, three decisions: that it exists, what was shared there, and its numbers. */
function Account({ link, refresh }: { link: ProfileLink; refresh(): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const action = useAction();
  const a = link.account!;
  const act = (work: () => Promise<unknown>) => action.run(async () => { try { await work(); } finally { await refresh(); } });
  const numbers = ([["followers", a.followers], ["posts", a.posts], ["monthViews", a.monthViews], ["monthReach", a.monthReach]] as const).filter(([, n]) => typeof n === "number");
  return (
    <>
      <Notice code={action.error ?? a.error} />
      {numbers.length > 0 && <dl className="numbers">{numbers.map(([name, n]) => <div key={name}><dt>{t(`account.${name}`)}</dt><dd>{n!.toLocaleString(locale)}</dd></div>)}</dl>}
      {!a.insights && <p className="notice">{t("account.noInsights")}</p>}
      {a.comments === false && <p className="notice">{t("account.noComments")}</p>}
      <p>{t("account.analysis")}</p>
      <h3>{t("account.who")}</h3>
      {(["visibility", "posts", "stats"] as const).map((part) => (
        <Field key={part} label={t(`account.part.${part}`)} hint={t(`account.part.${part}Hint`)}>
          {(p) => <select {...p} disabled={action.busy} value={link[part]} onChange={(e) => act(() => api(`/knowledge/links/${link.id}`, "PUT", { [part]: e.target.value }))}>{VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}</select>}
        </Field>
      ))}
      <p>{t("account.whoHint")}</p>
      <div className="row">
        <button type="button" disabled={action.busy} onClick={() => act(() => api("/knowledge/refresh", "POST", { id: `link:${link.id}` }))}>{t(action.busy ? "account.reading" : "feeds.read")}</button>
        <button type="button" className="quiet" disabled={action.busy} onClick={() => confirm(t("account.disconnectConfirm")) && void act(() => api(`/knowledge/links/${link.id}/account`, "DELETE"))}>{t("account.disconnect")}</button>
      </div>
      {a.readAt && <small>{t("feeds.last", { when: new Date(a.readAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) })}</small>}
    </>
  );
}

/** Sources that live elsewhere: read them again now, or on a schedule. */
function Feeds({ refresh }: { refresh(): Promise<void> }) {
  const t = useT();
  const { locale } = useLocale();
  const action = useAction();
  const feeds = useLoad<Feed[]>("/knowledge/feeds"), plan = useLoad<RefreshPlan>("/settings/refresh");
  const [result, setResult] = useState<{ id: string; changed: number }[]>([]);
  if (!feeds.data?.length || !plan.data) return null;
  const read = (id: string | null) => { setResult([]); return action.run(async () => { setResult(await api("/knowledge/refresh", "POST", { id })); feeds.setData(await api("/knowledge/feeds")); await refresh(); }); };
  const name = (f: Feed) => (f.kind === "github" ? t("feeds.repos") : f.title);
  return (
    <section className="group">
      <div className="head"><h2>{t("feeds.title")}</h2>{feeds.data.length > 1 && <button type="button" disabled={action.busy} onClick={() => read(null)}>{t("feeds.all")}</button>}</div>
      <p>{t("feeds.text")}</p>
      <Notice code={action.error} />
      <ul className="list">
        {feeds.data.map((f) => { const now = result.find((r) => r.id === f.id); return (
          <li key={f.id}>
            <div><strong>{name(f)}</strong>
              {f.error ? <small className="mark bad">{t(`error.${f.error}`)}</small> : <small role="status">{now ? t(f.kind === "instagram" ? "feeds.posts" : now.changed ? "feeds.changed" : "feeds.same", { count: now.changed }) : f.lastAt ? t("feeds.last", { when: new Date(f.lastAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) }) : t("feeds.never")}</small>}
            </div>
            <button type="button" disabled={action.busy} aria-label={t("feeds.readNamed", { name: name(f) })} onClick={() => read(f.id)}>{t("feeds.read")}</button>
          </li>
        ); })}
      </ul>
      <Field label={t("feeds.every")} hint={t("feeds.everyHint")}>
        {(p) => <select {...p} disabled={action.busy} value={plan.data!.every} onChange={(e) => { const every = e.target.value as RefreshPlan["every"]; void action.run(async () => plan.setData(await api("/settings/refresh", "PUT", { every }))); }}>{(["off", "day", "week", "month"] as const).map((x) => <option key={x} value={x}>{t(`feeds.${x}`)}</option>)}</select>}
      </Field>
    </section>
  );
}

function Sources({ k, refresh }: Props) {
  const t = useT();
  const action = useAction();
  return (
    <>
      <Feeds key={k.links.length} refresh={refresh} />
      <h2>{t("feeds.everything")}</h2>
      <p className="lead">{t("knowledge.sourcesText")}</p>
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

/** Categories to decide on, next to the facts that wait for it. Ones that only rejected facts use come up only there. */
function Proposals({ k, refresh, rejected }: Props & { rejected: boolean }) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const types = new Map(k.entities.map((e) => [e.id, e.type]));
  const about = (p: Knowledge["proposals"][number]) => k.facts.filter((f) => (p.kind === "relation" ? f.relation === p.name : types.get(f.subjectId) === p.name || types.get(f.objectId ?? "") === p.name));
  const open = k.proposals.filter((p) => about(p).every((f) => f.status === "rejected") === rejected);
  if (!open.length) return null;
  const decide = (p: Knowledge["proposals"][number], approved: boolean) => action.run(async () => { await api("/knowledge/types", "PUT", { ...p, approved }); await refresh(); });
  return (
    <div className="card">
      <h2>{t("knowledge.proposals")}</h2>
      <p>{t("knowledge.proposalsText")}</p>
      <Notice code={action.error} />
      <ul className="list">
        {open.map((p) => {
          const name = p.kind === "entity" ? names.type(p.name) : names.relation(p.name);
          return (
            <li key={p.kind + p.name}>
              <div><strong>{name}</strong><small>{t(p.kind === "entity" ? "knowledge.kindEntity" : "knowledge.kindRelation")}</small>
                <Examples facts={about(p)} /></div>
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

/** The facts a new category came from, so that the owner knows what they decide about. */
function Examples({ facts }: { facts: KnowledgeFact[] }) {
  const t = useT();
  const names = useNames();
  const [all, setAll] = useState(false);
  return (
    <ul className="examples">
      {(all ? facts : facts.slice(0, 3)).map((f) => <li key={f.id}><b>{f.subject}</b> {names.relation(f.relation)} {[f.object, f.value].filter(Boolean).join(", ")}{f.evidence[0] && <small>“{f.evidence[0].quote}” · {f.evidence[0].title}</small>}</li>)}
      {!all && facts.length > 3 && <li><button type="button" className="quiet" onClick={() => setAll(true)}>{t("knowledge.moreFacts", { count: facts.length - 3 })}</button></li>}
    </ul>
  );
}

/** Facts of one status, in groups, so similar ones can be decided together. */
function Facts({ facts, owner, status, refresh, search, onSearch }: { facts: KnowledgeFact[]; owner?: string; status: FactStatus; refresh(): Promise<void>; search: Search; onSearch(s: Search): void }) {
  const t = useT();
  const { locale } = useLocale();
  const names = useNames();
  const action = useAction();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [visibility, setVisibility] = useState<Visibility | "">("");
  const [only, setOnly] = useState<Group | null>(null);
  const has = finder(search.text), who = status === "approved" ? search.who : "";
  const fits = (f: KnowledgeFact) => has(f.subject, names.relation(f.relation), f.object, f.value, f.started, f.ended, ...f.evidence.flatMap((e) => [e.quote, e.title]));
  const all = facts.filter((f) => f.status === status);
  const shown = all.filter((f) => (!who || f.effective === who) && fits(f));
  // What is looked for may be in another list.
  const elsewhere = search.text.trim() ? (["proposed", "approved", "rejected"] as const).filter((s) => s !== status).map((s) => ({ s, count: facts.filter((f) => f.status === s && fits(f) && (s !== "approved" || !search.who || f.effective === search.who)).length })).filter((x) => x.count) : [];
  const chosen = shown.filter((f) => picked.has(f.id)).map((f) => f.id);
  const single = chosen.length === 1 ? shown.find((f) => f.id === chosen[0]) : undefined;
  // What is known about an article belongs with the article.
  const written = new Set(facts.filter((f) => f.relation === "wrote").map((f) => f.object));
  const groups = [...Map.groupBy(shown, (f) => written.has(f.subject) ? "writing" : GROUPS.find(([, relations]) => relations.includes(f.relation))?.[0] ?? "other")]
    .sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const at = only && groups.some(([g]) => g === only) ? only : null;
  const pick = (ids: string[], on: boolean) => { action.clear(); setPicked((now) => { const next = new Set(now); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; }); };
  const send = (body: object) => action.run(async () => { await api("/knowledge/review", "POST", { ids: chosen, ...body }); setPicked(new Set()); await refresh(); });
  if (!all.length && !elsewhere.length) return <p className="empty">{t(status === "proposed" ? "knowledge.allDone" : "knowledge.nothing")}</p>;
  return (
    <>
      {status === "proposed" && all.length > 0 && <p className="lead">{t("knowledge.reviewText")}</p>}
      <div className="finder">
        <input type="search" aria-label={t("knowledge.find")} placeholder={t("knowledge.find")} value={search.text} onChange={(e) => onSearch({ ...search, text: e.target.value })} />
        {status === "approved" && <select aria-label={t("names.filter")} value={search.who} onChange={(e) => onSearch({ ...search, who: e.target.value as Search["who"] })}><option value="">{t("names.all")}</option>{VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}</select>}
      </div>
      {(search.text.trim() || who) && <p role="status" className="found">{shown.length ? t("knowledge.matches", { count: shown.length }) : t("knowledge.noMatch")}{elsewhere.map(({ s, count }) => <a key={s} href={`#knowledge/${LISTS[s]}`}>{t(`knowledge.${s}`)} ({count})</a>)}</p>}
      {groups.length > 1 && <div className="kinds" role="group" aria-label={t("knowledge.kinds")}>
        <button type="button" aria-pressed={!at} onClick={() => setOnly(null)}>{t("names.all")}<span className="count">{shown.length}</span></button>
        {groups.map(([group, items]) => <button key={group} type="button" aria-pressed={at === group} onClick={() => setOnly(group)}>{t(`group.${group}`)}<span className="count">{items.length}</span></button>)}
      </div>}
      {status === "approved" && shown.length > 0 && <small className="aside">{t("knowledge.openOnes")}</small>}
      {groups.filter(([group]) => !at || group === at).map(([group, items]) => {
        const every = items.every((f) => picked.has(f.id)), some = items.some((f) => picked.has(f.id));
        // What is said about the owner comes first and needs no name. The rest stands under what it is about.
        const subjects = [...Map.groupBy(items, (f) => f.subjectId)].sort(([a, [x]], [b, [y]]) => Number(b === owner) - Number(a === owner) || x!.subject.localeCompare(y!.subject, locale));
        return (
          <section key={group} className="group facts">
            <label className="check group-head"><input type="checkbox" checked={every} ref={(el) => { if (el) el.indeterminate = some && !every; }} onChange={() => pick(items.map((f) => f.id), !every)} /><h2>{t(`group.${group}`)}<span className="count">{items.length}</span></h2></label>
            {subjects.map(([id, about]) => (
              <div key={id} className="about">
                {id !== owner && <h3>{about[0]!.subject}</h3>}
                {[...Map.groupBy(about, (f) => f.relation)].map(([relation, told]) => (
                  <div key={relation} className="told">
                    <span className="relation">{names.line(relation)}</span>
                    <div>
                      {told.some(brief) && <div className="tokens">{told.filter(brief).map((f) => (
                        <label key={f.id} className="fact token"><input type="checkbox" checked={picked.has(f.id)} onChange={(e) => pick([f.id], e.target.checked)} /><span>{f.object}<Seen fact={f} /></span></label>
                      ))}</div>}
                      {told.some((f) => !brief(f)) && <ul>{told.filter((f) => !brief(f)).map((f) => (
                        <li key={f.id} className="fact">
                          <label className="check"><input type="checkbox" checked={picked.has(f.id)} onChange={(e) => pick([f.id], e.target.checked)} />
                            <span>{f.object && <b>{f.object}</b>}{f.value && <>{f.object && ", "}{f.value}</>}{(f.started || f.ended) && <> ({period(f.started, f.ended, locale)})</>}<Seen fact={f} /></span>
                          </label>
                          <details><summary>{t("knowledge.evidence")}</summary><Proof fact={f} /></details>
                        </li>
                      ))}</ul>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </section>
        );
      })}
      <Notice code={action.error} />
      {chosen.length > 0 && (
        <form className="decide" onSubmit={(e) => { e.preventDefault(); void send({ decision: "approve", visibility }); }}>
          <strong role="status">{t("knowledge.selected", { count: chosen.length })}</strong>
          {single && brief(single) && <details><summary>{t("knowledge.evidence")}</summary><Proof fact={single} /></details>}
          <select aria-label={t("knowledge.who")} required value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            <option value="" disabled>{t("knowledge.who")}</option>
            {VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}
          </select>
          <button className="primary" disabled={action.busy}>{t(status === "approved" ? "save" : "knowledge.approve")}</button>
          {status !== "rejected" && <button type="button" disabled={action.busy} onClick={() => send({ decision: "reject" })}>{t("knowledge.reject")}</button>}
        </form>
      )}
    </>
  );
}
/** Just a name, like a technology. Several fit on one line. */
const brief = (f: KnowledgeFact) => !!f.object && !f.value && !f.started && !f.ended;

/** Who sees an approved fact, when that is not everyone. */
function Seen({ fact: f }: { fact: KnowledgeFact }) {
  const t = useT();
  return f.status === "approved" && f.effective !== "public" ? <> <span className={`seen ${f.effective}`}>{t(`visibility.${f.effective}`)}</span></> : null;
}

/** Where a fact comes from, and why fewer people see it than was chosen. */
function Proof({ fact: f }: { fact: KnowledgeFact }) {
  const t = useT();
  return <>{f.evidence.map((e, i) => <blockquote key={i}>{e.quote}<cite>{e.title}</cite></blockquote>)}
    {f.status === "approved" && f.effective !== f.visibility && <small>{t("knowledge.limited", { chosen: t(`visibility.${f.visibility}`), who: t(`visibility.${f.effective}`) })}</small>}</>;
}

/** Relations that belong together for somebody who reads them. Whatever is new goes under "other". */
const GROUPS = [
  ["about", ["full_name", "headline", "description", "located_in", "link"]], ["work", ["works_at", "member_of", "volunteered_at", "part_of"]], ["projects", ["built", "contributed_to", "uses"]], ["writing", ["wrote", "covers", "spoke_at"]],
  ["education", ["studied_at", "holds", "received", "took_part_in", "organized"]], ["skills", ["knows", "speaks"]], ["personal", ["interested_in", "supports", "runs", "comes_from", "prefers", "aims_for"]],
] as const satisfies readonly (readonly [string, readonly string[]])[] as readonly (readonly [Group, readonly string[]])[];
type Group = "about" | "work" | "projects" | "writing" | "education" | "skills" | "personal" | "other";
const ORDER: Group[] = ["about", "work", "projects", "writing", "education", "skills", "personal", "other"];

/** Every name, one line each. Only what is not open to everyone says so. */
function Entities({ k, refresh }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const names = useNames();
  const action = useAction();
  const [find, setFind] = useState(""), [who, setWho] = useState<Visibility | "">(""), [open, setOpen] = useState<string | null>(null);
  const [gone, setGone] = useState<KnowledgeEntity | null>(null);
  const entities = k.entities.filter((e) => e.status === "approved" || e.owner);
  if (!entities.length && !gone) return <p className="empty">{t("knowledge.nothing")}</p>;
  const has = finder(find);
  const found = entities.filter((e) => (!who || e.visibility === who) && has(e.name));
  const groups = [...new Set(found.filter((e) => !e.owner).map((e) => e.type))].map((type) => ({ type, title: names.type(type), all: found.filter((e) => !e.owner && e.type === type).sort((a, b) => a.name.localeCompare(b.name, locale)) })).sort((a, b) => a.title.localeCompare(b.title, locale));
  const you = found.filter((e) => e.owner), shown = entities.find((e) => e.id === open);
  const row = (e: KnowledgeEntity) => <Row key={e.id} title={e.name} side={e.visibility === "public" ? undefined : t(`visibility.${e.visibility}`)} onOpen={() => setOpen(e.id)} />;
  return (
    <>
      <p className="lead">{t("knowledge.entitiesText")}</p>
      {gone && <p role="status" className="notice undo"><span>{t("map.removed", { name: gone.name })}</span><button type="button" disabled={action.busy} onClick={() => action.run(async () => { await api(`/knowledge/entities/${gone.id}/restore`, "POST"); await refresh(); setGone(null); })}>{t("map.undo")}</button></p>}
      <Notice code={action.error} />
      <div className="finder">
        <input type="search" aria-label={t("names.find")} placeholder={t("names.find")} value={find} onChange={(e) => setFind(e.target.value)} />
        <select aria-label={t("names.filter")} value={who} onChange={(e) => setWho(e.target.value as Visibility | "")}><option value="">{t("names.all")}</option>{VISIBILITIES.map((v) => <option key={v} value={v}>{t(`visibility.${v}`)}</option>)}</select>
      </div>
      {!found.length && <p className="empty" role="status">{t("names.none")}</p>}
      {you.length > 0 && <section className="group"><h2><Icon name="person" />{t("knowledge.you")}</h2><ul className="items">{you.map(row)}</ul></section>}
      {groups.map((g) => <section key={g.type} className="group"><h2><Icon name={icon(g.type)} />{g.title}<span className="count">{g.all.length}</span></h2><ul className="items two">{g.all.map(row)}</ul></section>)}
      {shown && <Sheet title={shown.name} onClose={() => setOpen(null)}><EntityDetails entity={shown} refresh={refresh} onRemoved={() => { setGone(shown); setOpen(null); }} /></Sheet>}
    </>
  );
}

function EntityDetails({ entity: e, refresh, onRemoved }: { entity: KnowledgeEntity; refresh(): Promise<void>; onRemoved(): void }) {
  const t = useT();
  const names = useNames();
  const action = useAction();
  const [name, setName] = useState(e.name);
  const act = (work: () => Promise<unknown>) => action.run(async () => { await work(); await refresh(); });
  const types = typesFor(e);
  return (
    <>
      <Notice code={action.error} />
      <form onSubmit={(x) => { x.preventDefault(); void act(() => api(`/knowledge/entities/${e.id}`, "PUT", { name: name.trim() })); }}>
        <Field label={t("names.name")}>{(p) => <span className="with-button"><input {...p} required maxLength={200} value={name} onChange={(x) => setName(x.target.value)} />{!!name.trim() && name.trim() !== e.name && <button className="primary" disabled={action.busy}>{t("save")}</button>}</span>}</Field>
      </form>
      {!e.owner && types.length > 1 && <Field label={t("names.type")}>{(p) => <select {...p} value={e.type} disabled={action.busy} onChange={(x) => act(() => api("/knowledge/sort", "PUT", { changes: [{ id: e.id, to: x.target.value }] }))}>{types.map((x) => <option key={x} value={x}>{names.type(x)}</option>)}</select>}</Field>}
      {e.status === "approved" && <Who value={e.visibility} disabled={action.busy} onChange={(visibility) => act(() => api(`/knowledge/entities/${e.id}`, "PUT", { visibility }))} />}
      <p><a href={e.owner ? "#knowledge/map" : `#knowledge/map/${e.id}`}>{t("names.onMap")}</a></p>
      {!e.owner && <p className="end"><button type="button" className="danger" disabled={action.busy} onClick={() => action.run(async () => { await api(`/knowledge/entities/${e.id}`, "DELETE"); onRemoved(); await refresh(); })}><Icon name="trash" />{t("map.remove")}</button></p>}
    </>
  );
}
