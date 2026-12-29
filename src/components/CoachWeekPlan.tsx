import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchWeeklyPlan, type LessonNow, type TrainingFormat, type WeeklyPlan } from "../api/dailyClient";

/** The mix of the week for the player's level: how the time splits, and why (shared/coach/format.js). */
export function TrainingMix({ format }: { format: TrainingFormat }) {
  const { t } = useTranslation("daily");
  const levelLine = format.level === null ? t("plan.format.levelUnknown")
    : t(format.levelSource === "typed" ? "plan.format.levelTyped" : "plan.format.levelGames", { level: format.level });
  const calcSessions = format.calcPerWeek;
  return <div className="coach-plan-format" data-testid="coach-plan-format" data-band={format.band}>
    <h3>{t("plan.format.title")}</h3>
    <p className="small">{levelLine}{format.level === null && <> <Link to="/profile">{t("plan.format.setLevel")}</Link></>}</p>
    <p className="small">{t(`plan.format.band.${format.band}`)}</p>
    <ul className="coach-plan-mix small">
      <li data-testid="coach-plan-mix-quick">{t("plan.format.quick", { minutes: format.week.quick, pct: format.shares.quick, cards: format.daily.quickCards, seconds: Math.round((format.limitMs.refutation ?? 30_000) / 1000) })}</li>
      <li data-testid="coach-plan-mix-plans">{t("plan.format.plans", { minutes: format.week.plans, pct: format.shares.plans, cards: format.daily.maxNewStrategy })}</li>
      <li data-testid="coach-plan-mix-calc">{t("plan.format.calc", { minutes: format.week.calc, pct: format.shares.calc, count: calcSessions })}</li>
      <li data-testid="coach-plan-mix-endgames">{t("plan.format.endgames", { pct: Math.round(format.daily.endgameShare * 100) })}</li>
    </ul>
    <p className="muted small">{t("plan.format.note")}</p>
  </div>;
}

/** What the lessons' own tests show, apart from the rates that come from real games. */
function LessonsInPlan({ lessons }: { lessons: LessonNow[] }) {
  const { t, i18n } = useTranslation(["daily", "lessons"]);
  const begun = lessons.filter((l) => l.phase !== "start");
  if (!begun.length) return null;
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "long" }) : "");
  return <div data-testid="coach-plan-lessons">
    <h3>{t("plan.lessons.title")}</h3>
    <ul className="small">{begun.map((l) => {
      const name = t(`lessons:${l.id}.short`); const passed = l.ideas.filter((i) => i.passedAt);
      const state = l.phase === "passed" ? t("plan.lessons.done", { name, date: day(l.passedAt) }) : l.testReady || l.phase === "test" ? t("plan.lessons.ready", { name })
        : l.phase === "waiting" ? t("plan.lessons.wait", { name, date: day(l.testDueAt) }) : t("plan.lessons.start", { name });
      return <li key={l.id}><Link to={`/lessons/${l.id}`}>{state.charAt(0).toUpperCase() + state.slice(1)}</Link>{l.phase !== "passed" && passed.length > 0 && <> {t("plan.lessons.ideas", { ideas: passed.map((i) => t(`lessons:${l.id}.ideas.${i.id}`)).join("; ") })}</>}</li>;
    })}</ul>
    <p className="muted small">{t("plan.lessons.note")}</p>
  </div>;
}

/** The coach's week: one focus, its drills, the commitments and whether the focus is going down in real games. */
export function CoachWeekPlan({ onStart, busy }: { onStart: () => void; busy?: boolean }) {
  const { t } = useTranslation("daily");
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);
  useEffect(() => { fetchWeeklyPlan().then(setPlan).catch(() => setPlan(null)); }, []);
  if (!plan) return null;
  if (!plan.focus) return <section className="card coach-plan" data-testid="coach-plan">
    <h2>{t("plan.title")}</h2>
    <p className="muted">{t("plan.noFocus")}</p>
    <LessonsInPlan lessons={plan.lessons?.all ?? []} />
    {plan.format && <TrainingMix format={plan.format} />}
  </section>;
  const focusName = t(`patterns:catalog.${plan.focus.patternId}.title`);
  const p = plan.progress; const c = plan.commitments; const th = plan.thinking.week;
  const fmt = (v: number | null) => (v === null ? "—" : String(v).replace(".", t("plan.decimal")));
  return <section className="card coach-plan" data-testid="coach-plan">
    <h2>{t("plan.title")}</h2>
    <p className="coach-plan-focus" data-testid="coach-plan-focus">{t("plan.focus", { name: focusName })}</p>
    <p className="muted small">{t("plan.why", { errors: plan.focus.why.errors, per100: fmt(plan.focus.why.per100) })}</p>
    {plan.brain?.tactical && <p className="small" data-testid="coach-plan-brain">
      {t("plan.brain.curriculum", { action: t(`patterns:curriculum.action.${plan.brain.tactical.action}`) })}{" "}
      {t(`patterns:curriculum.reason.${plan.brain.tactical.reasonKey}`, { defaultValue: "" })}
      {plan.brain.tactical.hypothesis && <> {t("plan.brain.hypothesis", { statement: plan.brain.tactical.hypothesis.statement })}</>}
    </p>}

    {plan.strategy && <p data-testid="coach-plan-strategy">{t("plan.strategy", { name: t(`strategy:theme.${plan.strategy.themeId}.name`) })} · <Link to="/strategy">{t("plan.strategyCta")}</Link>
      {plan.brain?.strategy && <><br /><span className="muted small" data-testid="coach-plan-strategy-status">{t(`plan.brain.strategy.${plan.brain.strategy.status}`, { right: plan.brain.strategy.evidence.readingsCorrect, total: plan.brain.strategy.evidence.readings })}</span></>}</p>}

    {p && <div className="coach-plan-check" data-testid="coach-plan-verdict">
      <h3>{t("plan.checkTitle")}</h3>
      <p><strong>{t(`plan.verdict.${p.verdict}`)}</strong>{" "}
        {p.verdict === "not_enough"
          ? t("plan.notEnough", { recent: p.recent.decisions, needRecent: plan.rules.minRecentDecisions, baseline: p.baseline.decisions, needBaseline: plan.rules.minBaselineDecisions })
          : t("plan.compare", { recent: fmt(p.recent.per100), baseline: fmt(p.baseline.per100) })}</p>
      <table className="coach-plan-history small">
        <caption className="muted small">{t("plan.historyCaption")}</caption>
        <thead><tr><th scope="col">{t("progress.week")}</th>{p.history.map(h => <th key={h.week} scope="col">{h.week.slice(-3)}</th>)}</tr></thead>
        <tbody><tr><th scope="row">{t("plan.per100")}</th>{p.history.map(h => <td key={h.week}>{h.decisions ? fmt(h.per100) : "—"}</td>)}</tr></tbody>
      </table>
    </div>}

    <LessonsInPlan lessons={plan.lessons?.all ?? []} />
    {plan.format && <TrainingMix format={plan.format} />}

    <h3>{t("plan.commitTitle")}</h3>
    <ul className="coach-plan-commitments">
      <li>{c.trainingDays.done >= c.trainingDays.target ? "✓" : "○"} {t("plan.trainingDays", { done: c.trainingDays.done, target: c.trainingDays.target })}</li>
      <li>{c.focusDrills.done > 0 ? "✓" : "○"} {t("plan.focusDrills", { done: c.focusDrills.done, correct: c.focusDrills.correct, available: plan.drills.total })}</li>
      {plan.strategy && c.strategyDrills && <li>{c.strategyDrills.done > 0 ? "✓" : "○"} {t("plan.strategyDrills", { done: c.strategyDrills.done, correct: c.strategyDrills.correct })}{c.strategyDrills.readings ? <> · {t("plan.strategyReadings", { done: c.strategyDrills.readings, correct: c.strategyDrills.readingsCorrect ?? 0 })}</> : null}</li>}
      <li>{c.reviews.total > 0 && c.reviews.done >= c.reviews.total ? "✓" : "○"} {c.reviews.total ? t("plan.reviews", { done: c.reviews.done, total: c.reviews.total }) : t("plan.reviewsNone")}</li>
      <li>{c.analyses.done >= c.analyses.target ? "✓" : "○"} {t("plan.analyses", { done: c.analyses.done, target: c.analyses.target })}</li>
      {c.calculation && <li data-testid="coach-plan-calc">{c.calculation.done >= c.calculation.target ? "✓" : "○"} <Link to="/calc">{t("plan.calculation", { done: Math.min(c.calculation.done, c.calculation.target), target: c.calculation.target })}</Link></li>}
    </ul>

    {th.analyses > 0 && <div data-testid="coach-plan-thinking">
      <h3>{t("plan.thinkingTitle")}</h3>
      <p className="small">{t("plan.thinkingOpponent", { pct: th.consideredOpponentPct ?? 0, count: th.analyses })}
        {th.sawReplyPct !== null && <> {t("plan.thinkingReply", { pct: th.sawReplyPct })}</>}
        {th.avgCandidates !== null && <> {t("plan.thinkingCandidates", { n: fmt(th.avgCandidates) })}</>}</p>
    </div>}

    <div className="btn-row">
      <button type="button" className="btn" disabled={busy} onClick={onStart} data-testid="coach-plan-start">{t("plan.start")}</button>
      <Link className="btn ghost" to="/review">{t("plan.reviewCta")}</Link>
    </div>
    <p className="muted small">{t("plan.descriptive")}</p>
  </section>;
}
