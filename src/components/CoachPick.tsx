import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchWeeklyPlan, startDailySession, type DailyOverview, type WeeklyPlan } from "../api/dailyClient";
import { chooseCoachPick } from "../domain/coachPick";

type Option = { title: string; body: string; to: string; testId: string };

/** The coach's one recommendation for right now, with the reason, the effort and the streak at stake. */
export function CoachPick({ overview }: { overview: DailyOverview }) {
  const { t } = useTranslation(["practice", "patterns", "lessons"]);
  const navigate = useNavigate();
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchWeeklyPlan().then(setPlan).catch(() => setPlan(null)); }, []);

  const kind = chooseCoachPick(overview); const lesson = overview.lessonToday;
  const focusName = plan?.focus ? t(`patterns:catalog.${plan.focus.patternId}.title`) : null;
  const days = plan?.commitments.trainingDays;
  async function startSession() {
    setBusy(true);
    try { const s = await startDailySession(); navigate(`/daily/session/${s.id}`); } finally { setBusy(false); }
  }

  const why = kind === "daily" || kind === "resume"
    ? focusName && plan?.focus
      ? t("hub.pick.whyFocus", { name: focusName, count: plan.focus.why.errors })
      : (overview.games?.analyzed ?? 1) === 0 ? t("hub.pick.whyGeneral") : t("hub.pick.whyDefault")
    : kind === "calc" ? (!overview.finishedToday && overview.format?.calcFirst
      ? t("hub.pick.whyCalcFirst", { level: overview.format.level ?? "", done: overview.calc?.done ?? 0, target: overview.calc?.target ?? 3 })
      : t("hub.pick.whyCalc", { done: overview.calc?.done ?? 0, target: overview.calc?.target ?? 2 }))
    : kind === "monthly" ? t("hub.pick.whyMonthly", { n: (overview.cycle?.blockIndex ?? 0) + 1 })
    : kind === "lesson" && lesson ? t(`hub.pick.lesson.why.${lesson.reason}`, { count: lesson.count ?? 0 })
    : kind === "review" ? t("hub.pick.whyReview") : t("hub.pick.whyDone");

  return <section className={`card coach-pick coach-pick-${kind}`} data-testid="coach-pick" data-kind={kind}>
    <p className="coach-pick-eyebrow">{t("hub.pick.eyebrow")}</p>
    <h2>{kind === "lesson" && lesson ? t(`hub.pick.lesson.title.${lesson.kind}`, { name: t(`lessons:${lesson.id}.short`) }) : t(`hub.pick.${kind}.title`)}</h2>
    <p className="coach-pick-why">{why}</p>
    <ul className="coach-pick-facts">
      {kind !== "done" && <li>{t(`hub.pick.${kind}.time`, { minutes: kind === "lesson" ? lesson?.minutes : overview.format?.minutes ?? 20 })}</li>}
      {kind === "lesson" && lesson && !overview.finishedToday && <li data-testid="coach-pick-cards">{t("hub.pick.lesson.cards", { minutes: lesson.cardMinutes })}</li>}
      {kind === "daily" && lesson?.started && <li data-testid="coach-pick-shorter">{t("hub.pick.lesson.shorter")}</li>}
      {(kind === "daily" || kind === "resume") && <li>{overview.streak ? t("hub.pick.streak", { count: overview.streak }) : t("hub.pick.streakNone")}</li>}
      {days && <li>{t("hub.pick.week", { done: Math.min(days.done, days.target), target: days.target })}</li>}
    </ul>
    <div className="btn-row">
      {(kind === "daily" || kind === "resume") && <button type="button" className="btn primary" disabled={busy} onClick={() => void startSession()} data-testid="coach-pick-start">{t(`hub.pick.${kind}.cta`)}</button>}
      {kind === "calc" && <Link className="btn primary" to="/calc" data-testid="coach-pick-start">{t("hub.pick.calc.cta")}</Link>}
      {kind === "calc" && !overview.finishedToday && <button type="button" className="btn ghost" disabled={busy} onClick={() => void startSession()} data-testid="coach-pick-daily-instead">{t("hub.pick.dailyInstead")}</button>}
      {kind === "review" && <Link className="btn primary" to="/review" data-testid="coach-pick-start">{t("hub.pick.review.cta")}</Link>}
      {kind === "monthly" && <Link className="btn primary" to="/plan#review" data-testid="coach-pick-start">{t("hub.pick.monthly.cta")}</Link>}
      {kind === "lesson" && <Link className="btn primary" to={`/lessons/${lesson?.id}`} data-testid="coach-pick-start">{t(`hub.pick.lesson.cta.${lesson?.kind}`)}</Link>}
      {(kind === "monthly" || kind === "lesson") && !overview.finishedToday && <button type="button" className="btn ghost" disabled={busy} onClick={() => void startSession()} data-testid="coach-pick-daily-instead">{t("hub.pick.dailyInstead")}</button>}
      {kind === "done" && <Link className="btn" to="/sparring" data-testid="coach-pick-start">{t("hub.pick.done.cta")}</Link>}
    </div>
  </section>;
}

/** Every other way to train, folded so that choosing stays optional. Opens itself for /daily#more. */
export function OtherWays() {
  const { t } = useTranslation("practice");
  const location = useLocation();
  const groups: { key: string; options: Option[] }[] = [
    { key: "personal", options: [
      { title: t("hub.calc.title"), body: t("hub.calc.body"), to: "/calc", testId: "hub-calc" },
      { title: t("patternsTitle"), body: t("patternsBody"), to: "/patterns", testId: "hub-patterns" },
      { title: t("hub.coach.title"), body: t("hub.coach.body"), to: "/coach", testId: "hub-coach" },
      { title: t("hub.review.title"), body: t("hub.review.body"), to: "/review", testId: "hub-review" },
      { title: t("hub.annotate.title"), body: t("hub.annotate.body"), to: "/annotate", testId: "hub-annotate" },
      { title: t("hub.exam.title"), body: t("hub.exam.body"), to: "/exam", testId: "hub-exam" },
    ] },
    { key: "play", options: [
      { title: t("play"), body: t("playBody"), to: "/sparring", testId: "hub-sparring" },
      { title: t("defenseTitle"), body: t("defenseBody"), to: "/sparring?topic=defense", testId: "hub-sparring-defense" },
      { title: t("closed"), body: t("closedBody"), to: "/sparring?topic=plans", testId: "hub-sparring-plans" },
    ] },
    { key: "general", options: [
      { title: t("hub.material.title"), body: t("hub.material.body"), to: "/lessons/material", testId: "hub-material" },
      { title: t("hub.kingPawn.title"), body: t("hub.kingPawn.body"), to: "/lessons/opposition", testId: "hub-king-pawn" },
      { title: t("hub.defenseLab.title"), body: t("hub.defenseLab.body"), to: "/defense", testId: "hub-defense" },
      { title: t("hub.lesson.title"), body: t("hub.lesson.body"), to: "/lesson", testId: "hub-lesson" },
      { title: t("hub.positions.title"), body: t("hub.positions.body"), to: "/train", testId: "hub-positions" },
    ] },
  ];
  return <details className="hub-more" id="more" data-testid="hub-more" open={location.hash === "#more"}>
    <summary>{t("hub.more")}</summary>
    <p className="muted small">{t("hub.moreHint")}</p>
    {groups.map((group) => <section className="hub-group" key={group.key} aria-labelledby={`hub-${group.key}`}>
      <h2 id={`hub-${group.key}`}>{t(`hub.${group.key}.title`)}</h2>
      <p className="muted small">{t(`hub.${group.key}.note`)}</p>
      <ul className="hub-list">
        {group.options.map((option) => <li key={option.testId} data-testid={option.testId}>
          <Link to={option.to}><strong>{option.title}</strong><span className="muted small">{option.body}</span></Link>
        </li>)}
      </ul>
    </section>)}
  </details>;
}
