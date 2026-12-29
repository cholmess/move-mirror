import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchDailyOverview, startDailySession, syncRecentGames, type DailyOverview } from "../api/dailyClient";
import { WeeklyProgress } from "./WeeklyProgress";
import { CoachWeekPlan } from "./CoachWeekPlan";
import { CoachPick, OtherWays } from "./CoachPick";
import { LessonBanner } from "./LessonView";
import { CycleStrip } from "./StudyCycle";

export function DailyHome() {
  const { t, i18n } = useTranslation(["daily", "practice"]);
  const navigate = useNavigate();
  const [overview, setOverview] = useState<DailyOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [sync, setSync] = useState<"idle" | "running" | "done" | "failed">("idle");
  const load = () => fetchDailyOverview().then(setOverview).catch(() => setOverview(null));
  useEffect(() => { void load(); }, []);
  async function start() { setBusy(true); try { const s = await startDailySession(); navigate(`/daily/session/${s.id}`); } finally { setBusy(false); } }
  async function fetchGames() {
    setSync("running");
    try { await syncRecentGames(); setSync("done"); void load(); } catch { setSync("failed"); }
  }
  if (!overview) return <div className="page"><h1>{t("title")}</h1></div>;
  const job = overview.analysis;
  const games = overview.games ?? { analyzed: 0, needed: 0, online: true };
  // Below the first-finding threshold the plan is general; say so and show how to add games without Chess.com or Lichess.
  const general = games.analyzed < games.needed;
  const firstPending = !overview.first && !general;
  // One invitation at a time: the first finding goes before a new lesson.
  const lesson = overview.lessons?.find((l) => ["start", "baseline", "learn", "practice", "test"].includes(l.phase));
  return <div className="page" data-testid="daily-home">
    <h1>{t("title")}</h1>
    {!general && <CycleStrip cycle={overview.cycle} />}
    <CoachPick overview={overview} />
    {general && <section className="card general-plan" data-testid="general-plan">
      <p><strong>{t("home.generalTitle")}</strong> {t("home.generalBody", { needed: games.needed, analyzed: games.analyzed })}</p>
      <div className="btn-row">
        <Link className="btn" to="/import/manual" data-testid="general-notebook">{t("home.notebookCta")}</Link>
        <Link className="btn ghost" to="/import/scoresheet">{t("home.scoresheetCta")}</Link>
        <Link className="btn ghost" to="/coach/session" data-testid="general-foundations">{t("home.foundationsCta")}</Link>
      </div>
    </section>}
    {firstPending && <section className="card first-banner" data-testid="first-banner">
      <p><strong>{t("first.bannerTitle")}</strong> {t("first.banner")}</p>
      <Link className="btn" to="/first">{t("first.bannerCta")}</Link>
    </section>}
    {!firstPending && lesson && <LessonBanner phase={lesson.phase} />}
    <OtherWays />
    <h2 className="daily-week-heading">{t("home.weekHeading")}</h2>
    <CoachWeekPlan onStart={() => void start()} busy={busy} />
    {!overview.bank.available && <p className="muted small" data-testid="bank-missing">{t(games.analyzed === 0 ? "home.bankMissingNoGames" : "home.bankMissing")}</p>}
    {overview.bank.source === "fixture" && <p className="muted small">{t("home.bankFixture")}</p>}
    <section className="card">
      <h2>{t("home.gamesTitle")}</h2>
      {overview.pendingReviews > 0 && <p>{t("home.reviewsPending", { count: overview.pendingReviews })}</p>}
      {job.status === "running" && <p className="muted small" data-testid="daily-analysis">{t("home.analysis", { done: job.completedGames, total: job.totalGames })} · {t("home.analysisRemaining", { count: Math.max(0, job.totalGames - job.completedGames) })}</p>}
      <div className="btn-row">
        <Link className="btn" to="/review">{t("home.reviewCta")}</Link>
        {games.online && <button type="button" className="btn ghost" disabled={sync === "running"} onClick={() => void fetchGames()} data-testid="daily-sync">{sync === "running" ? t("home.syncing") : t("home.syncCta")}</button>}
      </div>
      {sync === "done" && <p className="muted small" aria-live="polite">{t("home.syncDone")}</p>}
      {sync === "failed" && <p className="error small" aria-live="polite">{t("home.syncFailed")}</p>}
      {overview.lastSyncAt && sync !== "done" && <p className="muted small" data-testid="daily-last-sync">{t("home.lastSync", { when: new Date(overview.lastSyncAt).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }) })}{overview.autoSync && <> {t("home.autoSync")}</>}</p>}
    </section>
    <WeeklyProgress />
  </div>;
}
