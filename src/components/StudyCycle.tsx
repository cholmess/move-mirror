import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { closeMonthlyReview, endCycle, fetchCycle, startCycle, type Cycle, type CycleChange, type CycleNow, type CycleOverview, type MonthlyReview } from "../api/cycleClient";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)} %`);

/** A pattern or a strategic theme, by name. */
function useNames() {
  const { t } = useTranslation(["cycle", "patterns", "strategy"]);
  return {
    pattern: (id: string | null | undefined) => (id ? t(`patterns:catalog.${id}.title`) : t("cycle:none")),
    theme: (id: string | null | undefined) => (id ? t(`strategy:theme.${id}.name`) : t("cycle:none")),
  };
}

/** One line per change the monthly review proposes, in plain words, with the number behind it. */
function ChangeLine({ change }: { change: CycleChange }) {
  const { t } = useTranslation("cycle");
  const n = useNames();
  const values: Record<string, unknown> = { ...change };
  if ("patternId" in change) values.name = n.pattern(change.patternId);
  if ("themeId" in change) values.name = n.theme(change.themeId);
  if (change.kind === "focus_next") { values.from = n.pattern(change.from); values.to = n.pattern(change.to); }
  if (change.kind === "theme_next") { values.from = n.theme(change.from); values.to = n.theme(change.to); }
  if (change.kind === "theme_new") values.to = n.theme(change.to);
  if (change.kind === "calc_habit") values.habit = t(`habit.${change.check}`);
  return <li data-testid={`cycle-change-${change.kind}`}>{t(`change.${change.kind}`, values)}</li>;
}

/** The numbers of a block against the starting point: the same view for "this month so far" and the monthly review. */
function MonthResults({ review, cycle }: { review: MonthlyReview; cycle: Cycle }) {
  const { t, i18n } = useTranslation("cycle");
  const n = useNames();
  const dec = (v: number | null) => (v === null ? "—" : v.toLocaleString(i18n.language, { maximumFractionDigits: 1 }));
  const tac = review.tactical; const str = review.strategy; const calc = review.calc; const habit = review.habit;
  return <div className="cycle-results">
    <table className="cycle-table small">
      <thead><tr><th scope="col">{t("results.objective")}</th><th scope="col">{t("results.start")}</th><th scope="col">{t("results.month")}</th><th scope="col">{t("results.target")}</th><th scope="col">{t("results.verdict")}</th></tr></thead>
      <tbody>
        {tac && <tr data-testid="cycle-row-tactical" data-verdict={tac.verdict}>
          <th scope="row">{t("results.tactical", { name: n.pattern(tac.patternId) })}</th>
          <td data-label={t("results.start")}>{tac.baseline.decisions ? t("results.per100", { value: dec(tac.baseline.per100) }) : "—"}<br /><span className="muted">{t("results.decisions", { count: tac.baseline.decisions })}</span></td>
          <td data-label={t("results.month")}>{tac.block.decisions ? t("results.per100", { value: dec(tac.block.per100) }) : "—"}<br /><span className="muted">{t("results.decisions", { count: tac.block.decisions })}</span></td>
          <td data-label={t("results.target")}>{tac.target === null ? "—" : t("results.per100", { value: dec(tac.target) })}</td>
          <td data-label={t("results.verdict")}><strong>{t(`verdict.tactical.${tac.verdict}`)}</strong></td>
        </tr>}
        {str && <tr data-testid="cycle-row-strategy" data-verdict={str.verdict}>
          <th scope="row">{t("results.strategy", { name: n.theme(str.themeId) })}</th>
          <td data-label={t("results.start")}>{str.baseline.readings ? `${pct(str.baseline.share)} (${str.baseline.correct}/${str.baseline.readings})` : "—"}</td>
          <td data-label={t("results.month")}>{str.block.readings ? `${pct(str.block.share)} (${str.block.correct}/${str.block.readings})` : "—"}</td>
          <td data-label={t("results.target")}>{pct(str.target)}</td>
          <td data-label={t("results.verdict")}><strong>{t(`verdict.strategy.${str.verdict}`)}</strong></td>
        </tr>}
        <tr data-testid="cycle-row-calc">
          <th scope="row">{t("results.calc")}</th>
          <td data-label={t("results.start")}>—</td>
          <td data-label={t("results.month")}>{t("results.sessions", { done: calc.sessions, target: calc.target })}</td>
          <td data-label={t("results.target")}>{t("results.sessionsTarget", { count: calc.target })}</td>
          <td data-label={t("results.verdict")}><strong>{calc.sessions >= calc.target && calc.target > 0 ? t("verdict.done") : t("verdict.missing")}</strong></td>
        </tr>
        <tr data-testid="cycle-row-habit">
          <th scope="row">{t("results.habit")}</th>
          <td data-label={t("results.start")}>—</td>
          <td data-label={t("results.month")}>{t("results.days", { done: Math.min(habit.days, habit.target), target: habit.target })}</td>
          <td data-label={t("results.target")}>{t("results.daysTarget", { count: Math.round(habit.target / Math.max(1, review.weeks)) })}</td>
          <td data-label={t("results.verdict")}><strong>{pct(habit.adherence)}</strong></td>
        </tr>
      </tbody>
    </table>
    {calc.positions > 0 && <p className="small" data-testid="cycle-calc-checks">{t("results.checks", {
      candidates: pct(calc.checks.candidates.share), defence: pct(calc.checks.defence.share), evaluation: pct(calc.checks.evaluation.share), decision: pct(calc.checks.decision.share), count: calc.positions })}</p>}
    <p className="small muted">{t("results.games", { count: habit.games, target: habit.gamesTarget })}
      {habit.reviews.total > 0 && <> {t("results.reviews", { done: habit.reviews.done, total: habit.reviews.total })}</>}
      {review.rating.before !== null && review.rating.after !== null && <> {t("results.rating", { before: review.rating.before, after: review.rating.after })}</>}</p>
    {tac?.verdict === "not_enough" && <p className="small muted">{t("results.notEnoughTactical", { need: 80, start: tac.baseline.decisions, month: tac.block.decisions })}</p>}
    <p className="muted small">{t("results.since", { date: new Date(cycle.baseline.from).toLocaleDateString(i18n.language, { dateStyle: "medium" }) })}</p>
  </div>;
}

function Timeline({ cycle, now }: { cycle: Cycle; now: CycleNow | null }) {
  const { t, i18n } = useTranslation("cycle");
  const n = useNames();
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  return <ol className="cycle-timeline" data-testid="cycle-timeline">
    {cycle.blocks.map((b) => {
      const state = b.review ? "done" : now && b.index === now.blockIndex ? "current" : "next";
      return <li key={b.index} className={`cycle-block cycle-block-${state}`} data-state={state}>
        <p className="cycle-block-title"><strong>{t("month", { n: b.index + 1 })} · {t(`phase.${b.phase}.name`)}</strong> <span className="muted small">{date(b.startsAt)} – {date(b.endsAt)}</span></p>
        <p className="small">{t(`phase.${b.phase}.short`)}</p>
        {b.patternId !== undefined && <p className="small">{t("blockFocus", { pattern: n.pattern(b.patternId), theme: n.theme(b.themeId) })}</p>}
        {b.patternId === undefined && <p className="small muted">{t("blockLater")}</p>}
        {b.review && <p className="small" data-testid={`cycle-block-review-${b.index}`}>{b.review.improved.length ? t("reviewImproved", { list: b.review.improved.map((k) => t(`area.${k}`)).join(", ") }) : t("reviewNothing")}
          {b.review.note && <><br /><span className="muted">«{b.review.note}»</span></>}</p>}
      </li>;
    })}
  </ol>;
}

function StartCycle({ proposal, onStarted }: { proposal: Cycle; onStarted: (o: CycleOverview) => void }) {
  const { t } = useTranslation("cycle");
  const n = useNames();
  const [weeks, setWeeks] = useState(proposal.weeks);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const o = proposal.objectives; const b = proposal.baseline;
  async function start() {
    setBusy(true); setError(false);
    try { onStarted(await startCycle(weeks, goal)); } catch { setError(true); } finally { setBusy(false); }
  }
  return <section className="card cycle-start" data-testid="cycle-start">
    <h2>{t("start.title")}</h2>
    <p>{t("start.why")}</p>
    <h3>{t("start.objectives")}</h3>
    <ul className="cycle-objectives">
      {o.tactical ? <li data-testid="cycle-objective-tactical">{o.tactical.target !== null && b.tactical
        ? t("objective.tactical", { name: n.pattern(o.tactical.patternId), from: b.tactical.per100, to: o.tactical.target })
        : t("objective.tacticalNoBase", { name: n.pattern(o.tactical.patternId) })}</li>
        : <li>{t("objective.tacticalNone")}</li>}
      {o.strategy && <li data-testid="cycle-objective-strategy">{t("objective.strategy", { name: n.theme(o.strategy.themeId), target: Math.round(o.strategy.target * 100) })}</li>}
      <li data-testid="cycle-objective-calc">{t("objective.calc", { count: Math.round(o.calc.sessions * weeks / proposal.weeks), pct: Math.round(o.calc.checkTarget * 100) })}</li>
      <li>{t("objective.habit", { days: o.habit.daysPerWeek })}</li>
    </ul>
    <fieldset className="cycle-length">
      <legend>{t("start.length")}</legend>
      {[8, 12].map((w) => <label key={w}><input type="radio" name="cycle-weeks" value={w} checked={weeks === w} onChange={() => setWeeks(w)} data-testid={`cycle-weeks-${w}`} /> {t(`start.weeks${w}`)}</label>)}
    </fieldset>
    <ol className="cycle-phases small">
      {(weeks <= 8 ? ["foundation", "transfer"] : ["foundation", "consolidate", "transfer"]).map((p, i) => <li key={p}><strong>{t("month", { n: i + 1 })} · {t(`phase.${p}.name`)}:</strong> {t(`phase.${p}.short`)}</li>)}
    </ol>
    <label className="cycle-goal">{t("start.goal")}
      <input type="text" maxLength={280} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t("start.goalPlaceholder")} data-testid="cycle-goal" />
    </label>
    <p className="muted small">{t("start.note")}</p>
    {error && <p className="error small" role="alert">{t("error")}</p>}
    <div className="btn-row"><button type="button" className="btn primary" disabled={busy} onClick={() => void start()} data-testid="cycle-start-btn">{t("start.cta", { weeks })}</button></div>
  </section>;
}

function ReviewCard({ overview, onDone }: { overview: CycleOverview; onDone: (o: CycleOverview) => void }) {
  const { t } = useTranslation("cycle");
  const cycle = overview.current!; const review = cycle.progress;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function close(apply: boolean) {
    setBusy(true); setError(false);
    try { onDone(await closeMonthlyReview(apply, note)); } catch { setError(true); } finally { setBusy(false); }
  }
  const month = cycle.now.blockIndex + 1;
  return <section className="card cycle-review" id="review" data-testid="cycle-review">
    <p className="eyebrow">{t("review.eyebrow")}</p>
    <h2>{t("review.title", { n: month })}</h2>
    <p>{t("review.intro")}</p>
    <h3>{t("review.improved")}</h3>
    <p className="cycle-list" data-testid="cycle-review-improved">{review.improved.length ? review.improved.map((k) => t(`area.${k}`)).join(", ") : t("review.nothingYet")}</p>
    {review.notYet.length > 0 && <><h3>{t("review.notYet")}</h3><p className="cycle-list" data-testid="cycle-review-notyet">{review.notYet.map((k) => t(`area.${k}`)).join(", ")}</p></>}
    <MonthResults review={review} cycle={cycle} />
    <h3>{review.last ? t("review.lastChanges") : t("review.changes", { n: month + 1 })}</h3>
    {review.changes.length ? <ul className="cycle-changes">{review.changes.map((c, i) => <ChangeLine key={i} change={c} />)}</ul> : <p>{t("review.noChanges")}</p>}
    <label className="cycle-note">{t("review.note")}
      <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("review.notePlaceholder")} data-testid="cycle-review-note" />
    </label>
    {error && <p className="error small" role="alert">{t("error")}</p>}
    <div className="btn-row">
      <button type="button" className="btn primary" disabled={busy} onClick={() => void close(true)} data-testid="cycle-review-apply">{review.last ? t("review.finish") : t("review.apply", { n: month + 1 })}</button>
      {!review.last && <button type="button" className="btn ghost" disabled={busy} onClick={() => void close(false)} data-testid="cycle-review-keep">{t("review.keep")}</button>}
    </div>
    <p className="muted small">{t("review.descriptive")}</p>
  </section>;
}

/** "Mi plan": the study cycle with its objectives, the four-week blocks and the monthly review. */
export function StudyCycle() {
  const { t, i18n } = useTranslation("cycle");
  const n = useNames();
  const [overview, setOverview] = useState<CycleOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  useEffect(() => { fetchCycle().then(setOverview).catch(() => setFailed(true)); }, []);
  useEffect(() => { if (overview?.current?.now.reviewDue && window.location.hash === "#review") document.getElementById("review")?.scrollIntoView(); }, [overview]);
  if (failed) return <div className="page"><h1>{t("title")}</h1><p className="error">{t("error")}</p></div>;
  if (!overview) return <div className="page"><h1>{t("title")}</h1></div>;
  const cycle = overview.current;
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { dateStyle: "medium" });
  return <div className="page study-cycle" data-testid="study-cycle">
    <h1>{t("title")}</h1>
    {!cycle && overview.proposal && <StartCycle proposal={overview.proposal} onStarted={setOverview} />}
    {cycle && <>
      <section className="card cycle-header" data-testid="cycle-header">
        <p className="eyebrow">{t("header.eyebrow", { weeks: cycle.weeks })}</p>
        <h2 data-testid="cycle-week">{t("header.week", { week: cycle.now.week, weeks: cycle.weeks })} · {t("month", { n: cycle.now.blockIndex + 1 })}: {t(`phase.${cycle.now.phase}.name`)}</h2>
        {cycle.goal && <p className="cycle-goal-text">{t("header.goal", { goal: cycle.goal })}</p>}
        <p>{t(`phase.${cycle.now.phase}.long`)}</p>
        <p className="small"><strong>{t("header.thisMonth")}</strong> {t("blockFocus", { pattern: n.pattern(cycle.now.patternId), theme: n.theme(cycle.now.themeId) })}
          {" "}{t("header.days", { days: cycle.now.trainingDays })}{cycle.now.calcBonus > 0 && <> {t("header.calcBonus")}</>}</p>
        {!cycle.now.reviewDue && <p className="muted small">{t("header.nextReview", { date: date(cycle.now.blockEndsAt) })}</p>}
        <div className="btn-row"><Link className="btn" to="/daily">{t("header.today")}</Link></div>
      </section>
      {cycle.now.reviewDue && <ReviewCard overview={overview} onDone={setOverview} />}
      <section className="card">
        <h2>{t("timeline")}</h2>
        <Timeline cycle={cycle} now={cycle.now} />
      </section>
      {!cycle.now.reviewDue && <section className="card cycle-progress" data-testid="cycle-progress">
        <h2>{t("soFar.title", { n: cycle.now.blockIndex + 1 })}</h2>
        <p className="muted small">{t("soFar.note")}</p>
        <MonthResults review={cycle.progress} cycle={cycle} />
      </section>}
      <section className="card">
        <h2>{t("objectivesTitle")}</h2>
        <ul className="cycle-objectives">
          {cycle.objectives.tactical && <li>{cycle.objectives.tactical.target !== null && cycle.baseline.tactical
            ? t("objective.tactical", { name: n.pattern(cycle.objectives.tactical.patternId), from: cycle.baseline.tactical.per100, to: cycle.objectives.tactical.target })
            : t("objective.tacticalNoBase", { name: n.pattern(cycle.objectives.tactical.patternId) })}</li>}
          {cycle.objectives.strategy && <li>{t("objective.strategy", { name: n.theme(cycle.objectives.strategy.themeId), target: Math.round(cycle.objectives.strategy.target * 100) })}</li>}
          <li>{t("objective.calc", { count: cycle.objectives.calc.sessions, pct: Math.round(cycle.objectives.calc.checkTarget * 100) })}</li>
          <li>{t("objective.habit", { days: cycle.objectives.habit.daysPerWeek })}</li>
        </ul>
        <p className="muted small">{t("objectivesNote")}</p>
        {!confirmEnd && <button type="button" className="btn ghost small" onClick={() => setConfirmEnd(true)} data-testid="cycle-end">{t("end.cta")}</button>}
        {confirmEnd && <p className="small">{t("end.confirm")}{" "}
          <button type="button" className="btn ghost small" onClick={() => void endCycle().then(setOverview).catch(() => setFailed(true))} data-testid="cycle-end-confirm">{t("end.yes")}</button>{" "}
          <button type="button" className="btn ghost small" onClick={() => setConfirmEnd(false)}>{t("end.no")}</button></p>}
      </section>
    </>}
    {overview.past.length > 0 && <section className="card" data-testid="cycle-past">
      <h2>{t("past.title")}</h2>
      <ul>{[...overview.past].reverse().map((c) => <li key={c.id} className="small">
        {t("past.row", { weeks: c.weeks, from: date(c.startedAt), to: c.finishedAt ? date(c.finishedAt) : "—" })}{c.abandoned && <> · {t("past.abandoned")}</>}
        {c.goal && <> · «{c.goal}»</>}
        <ul>{c.blocks.filter((b) => b.review).map((b) => <li key={b.index}>{t("month", { n: b.index + 1 })}: {n.pattern(b.patternId)} · {b.review!.improved.length ? t("reviewImproved", { list: b.review!.improved.map((k) => t(`area.${k}`)).join(", ") }) : t("reviewNothing")}</li>)}</ul>
      </li>)}</ul>
    </section>}
  </div>;
}

/** The cycle in one line on "Hoy": where you are in the plan, or an invitation to make one. */
export function CycleStrip({ cycle }: { cycle: CycleNow | null | undefined }) {
  const { t } = useTranslation("cycle");
  if (!cycle) return <p className="cycle-strip small" data-testid="cycle-strip" data-state="none">{t("strip.none")} <Link to="/plan">{t("strip.noneCta")}</Link></p>;
  return <p className="cycle-strip small" data-testid="cycle-strip" data-state={cycle.reviewDue ? "review" : "active"}>
    <strong>{t("header.week", { week: cycle.week, weeks: cycle.weeks })}</strong> · {t("month", { n: cycle.blockIndex + 1 })}: {t(`phase.${cycle.phase}.name`)}{" "}
    <Link to={cycle.reviewDue ? "/plan#review" : "/plan"}>{cycle.reviewDue ? t("strip.review") : t("strip.cta")}</Link>
  </p>;
}
