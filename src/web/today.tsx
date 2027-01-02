import { useState } from "react";
import type { Status, Today } from "../shared/schema.js";
import { api } from "./api.js";
import { brief } from "./dates.js";
import { useLocale, useT, type Key } from "./i18n.js";
import { Field, Form, Loaded, Notice, Sheet, useAction, useLoad } from "./ui.js";

const SPANS = [1, 7, 30] as const;
type Gap = Today["gaps"][number];

/** The first page: what happened, and what is worth doing about it. */
export function TodayPage({ status }: { status: Status }) {
  const t = useT();
  const [days, setDays] = useState<(typeof SPANS)[number]>(7);
  return (
    <>
      <h1>{t("nav.today")}</h1>
      <div className="segments" role="group" aria-label={t("today.span")}>{SPANS.map((d) => <button key={d} type="button" aria-pressed={d === days} onClick={() => setDays(d)}>{t(`today.span.${d}` as Key)}</button>)}</div>
      <Report key={days} days={days} status={status} />
    </>
  );
}

function Report({ days, status }: { days: number; status: Status }) {
  const t = useT();
  const { locale } = useLocale();
  const loaded = useLoad<Today>(`/today?days=${days}`);
  const action = useAction();
  const [answering, setAnswering] = useState<Gap | null>(null);
  const [added, setAdded] = useState(false);
  const done = (path: string) => void action.run(async () => { await api(path, "PUT"); loaded.load(); });
  return (
    <Loaded of={loaded}>{(d) => {
      const { now, before } = d.conversations;
      const quiet = !d.requests && !d.gaps.length && !d.chances.length && !d.odd.length && !d.rush;
      const most = Math.max(...d.topics.map((x) => x.count), 1);
      const from = (x: { who: string | null; at: string }) => `${x.who ?? t("conversations.whoAnonymous")}, ${brief(x.at, locale)}`;
      return (
        <div className="today">
          <p className="lead" role="status">{now === 0 ? t("today.nobody") : t(now === 1 ? "today.one" : "today.many", { n: now })}{now > 0 && d.known > 0 && ` ${t("today.known", { n: d.known })}`}{before > 0 && ` ${t("today.before", { n: before })}`}</p>
          <Notice code={action.error} />
          {added && <p className="notice" role="status">{t("today.added")} <a href="#knowledge">{t("today.review")}</a></p>}
          {quiet && now > 0 && <p className="empty">{t("today.quiet")}</p>}

          {d.requests > 0 && <section className="group"><a className="item" href="#requests"><span className="item-name"><b>{t(d.requests === 1 ? "today.request" : "today.requests", { n: d.requests })}</b><small>{t("today.requestsHint")}</small></span></a></section>}

          {d.chances.length > 0 && <section className="group"><h2>{t("today.chances")}</h2><ul className="list">{d.chances.map((c) => (
            <li key={c.conversation}><div><strong>{c.what}</strong>{c.next && <small>{c.next}</small>}<small>{t(`today.chance.${c.kind}`)} · {from(c)}</small></div>
              <span className="row"><a className="button" href={`#conversations/${c.conversation}`}>{t("today.open")}</a><button type="button" className="quiet" disabled={action.busy} aria-label={`${t("today.done")}: ${c.what}`} onClick={() => done(`/today/conversations/${c.conversation}/done`)}>{t("today.done")}</button></span></li>
          ))}</ul></section>}

          {d.gaps.length > 0 && <section className="group"><h2>{t("today.gaps")}</h2><p><small>{t("today.gapsHint", { name: status.assistant.name })}</small></p><ul className="list">{d.gaps.map((g) => (
            <li key={g.id}><div><strong>{g.question}</strong><small><a href={`#conversations/${g.conversation}`}>{t("today.conversation")}</a>{g.count > 1 && ` · ${t("today.times", { n: g.count })}`}</small></div>
              <span className="row"><button type="button" aria-label={`${t("today.answer")}: ${g.question}`} onClick={() => { setAdded(false); setAnswering(g); }}>{t("today.answer")}</button><button type="button" className="quiet" disabled={action.busy} aria-label={`${t("today.skip")}: ${g.question}`} onClick={() => done(`/today/gaps/${g.id}/done`)}>{t("today.skip")}</button></span></li>
          ))}</ul></section>}

          {(d.odd.length > 0 || d.rush) && <section className="group"><h2>{t("today.odd")}</h2><ul className="list">
            {d.rush && <li><div><strong>{t("today.rush", { n: d.rush.now })}</strong><small>{t("today.rushHint", { n: d.rush.usual })}</small></div></li>}
            {d.odd.map((o) => (
              <li key={o.conversation}><div><strong>{t(`today.odd.${o.kind}`)}</strong><small>{from(o)}</small></div>
                <span className="row"><a className="button" href={`#conversations/${o.conversation}`}>{t("today.open")}</a><button type="button" className="quiet" disabled={action.busy} aria-label={`${t("today.done")}: ${t(`today.odd.${o.kind}`)}, ${from(o)}`} onClick={() => done(`/today/conversations/${o.conversation}/done`)}>{t("today.done")}</button></span></li>
            ))}</ul></section>}

          {d.topics.length > 0 && <section className="group"><h2>{t("today.topics")}</h2><ul className="bars">{d.topics.map((x) => (
            <li key={x.name}><span>{x.name}</span><span className="bar" aria-hidden="true"><i style={{ width: `${(100 * x.count) / most}%` }} /></span><span>{x.count}{x.before === 0 && before > 0 && <small>{t("today.new")}</small>}</span></li>
          ))}</ul></section>}

          {d.waiting > 0 && <p><small>{t("today.waiting", { n: d.waiting })}</small></p>}
          {answering && <Sheet title={t("today.answer")} onClose={() => setAnswering(null)}><Answer gap={answering} onSaved={() => { setAnswering(null); setAdded(true); loaded.load(); }} /></Sheet>}
        </div>
      );
    }}</Loaded>
  );
}

/** Goes the same way as everything else the owner tells: facts are taken from it, and wait for a review. */
function Answer({ gap, onSaved }: { gap: Gap; onSaved(): void }) {
  const t = useT();
  const action = useAction();
  const [text, setText] = useState("");
  return (
    <Form action={action} submit={t("save")} onSave={async () => { await api(`/today/gaps/${gap.id}/answer`, "POST", { text }); onSaved(); }}>
      <p className="lead">{gap.question}</p>
      <Field label={t("today.yourAnswer")} hint={t("today.answerHint")}>{(p) => <textarea {...p} rows={4} required autoFocus maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
    </Form>
  );
}
