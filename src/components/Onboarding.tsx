import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { fetchJobs, updateIdentity } from "../api/gamesClient";
import { startOnboardingImport } from "../api/sessionClient";
import { fetchPatterns } from "../api/patternsClient";
import { FIRST_RULES } from "@shared/coach/first-finding.js";
import type { ImportJob } from "../types/games";
import { BrandMark } from "./BrandMark";
import { LanguageSelector } from "./LanguageSelector";

const TERMINAL = new Set(["completed", "completed_with_errors", "failed", "cancelled", "awaiting_review"]);
const PACES = ["blitz", "rapid", "classical"] as const;
const FIRST_MIN_GAMES = FIRST_RULES.minGames;

export function Onboarding({ displayName: initialName, onDone }: { displayName: string; onDone: () => void }) {
  const { t } = useTranslation(["common", "errors"]);
  const [displayName, setDisplayName] = useState(initialName);
  const [chessCom, setChessCom] = useState("");
  const [lichess, setLichess] = useState("");
  // Over-the-board players without Chess.com or Lichess start with puzzles and fundamentals, and record games later.
  const [offline, setOffline] = useState(false);
  const [rating, setRating] = useState("");
  const [pace, setPace] = useState<(typeof PACES)[number]>("rapid");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [jobIds, setJobIds] = useState<string[] | null>(null);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [analysis, setAnalysis] = useState<{ analyzed: number; eligible: number } | null>(null);

  useEffect(() => {
    if (!jobIds?.length) return;
    let stop = false;
    const tick = async () => {
      try {
        const { jobs: all } = await fetchJobs();
        if (!stop) setJobs(all.filter((job) => jobIds.includes(job.id)));
        const patterns = await fetchPatterns();
        if (!stop) setAnalysis({ analyzed: patterns.analyzedGames, eligible: patterns.eligibleGames });
      } catch { /* keep polling */ }
    };
    void tick();
    const timer = setInterval(tick, 2000);
    return () => { stop = true; clearInterval(timer); };
  }, [jobIds]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!offline && !chessCom.trim() && !lichess.trim()) return setError(t("pilot.needAccount"));
    setBusy(true);
    try {
      await updateIdentity({
        displayName: displayName.trim(),
        chessComUsernames: !offline && chessCom.trim() ? [chessCom.trim()] : [],
        lichessUsernames: !offline && lichess.trim() ? [lichess.trim()] : [],
        approxRating: rating.trim() ? Number(rating) : null,
        usualTimeControl: pace,
      });
      const started = await startOnboardingImport();
      setJobIds(started.jobIds);
    } catch (err) {
      const code = err instanceof Error ? err.message : "request_failed";
      setError(t(`errors:${code}`, { defaultValue: t("errors:identity_update_failed") }));
    } finally {
      setBusy(false);
    }
  };

  const done = jobIds !== null && jobs.length === jobIds.length && jobs.every((job) => TERMINAL.has(job.status));
  const ready = (analysis?.analyzed ?? 0) > 0;
  const remaining = analysis ? Math.max(0, analysis.eligible - analysis.analyzed) : null;
  // The first stop after onboarding is the first finding from the player's own games.
  const goToDaily = () => { window.history.replaceState(null, "", "/first"); onDone(); };
  const goTo = (path: string) => { window.history.replaceState(null, "", path); onDone(); };
  const noGames = jobIds !== null && (jobIds.length === 0 || (done && analysis !== null && analysis.eligible === 0));

  const step = jobIds === null ? 1 : 2;
  return (
    <main className="onboard">
      <header className="landing-top"><span className="landing-brand"><BrandMark /> MoveMirror</span><LanguageSelector compact /></header>
      <div className="onboard-grid">
      <aside className="onboard-aside">
        <h1>{t("pilot.welcomeTitle")}</h1>
        <p className="muted">{t("pilot.welcomeBody")}</p>
        <h2 className="onboard-steps-title">{t("pilot.stepsTitle")}</h2>
        <ol className="onboard-steps">
          {[1, 2, 3].map((n) => <li key={n} className={n === step ? "current" : n < step ? "done" : ""} aria-current={n === step ? "step" : undefined}>
            <span className="onboard-step-n" aria-hidden="true">{n < step ? "✓" : n}</span>
            <span><strong>{t(`pilot.step${n}`)}</strong><span className="muted small">{t(`pilot.step${n}b`)}</span></span>
          </li>)}
        </ol>
      </aside>
      <section className="card onboarding onboard-card" data-testid="pilot-onboarding">
        {jobIds === null ? (
          <form onSubmit={submit} className="form-grid">
            <label className="field field-wide" htmlFor="ob-name"><span>{t("pilot.displayName")}</span>
              <input id="ob-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={60} />
            </label>
            <label className="check-field field-wide onboard-offline" htmlFor="ob-offline">
              <input id="ob-offline" type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} data-testid="onboarding-offline" />
              <span>{t("pilot.offlineToggle")}</span>
            </label>
            {offline ? <p className="muted small field-wide field-note">{t("pilot.offlineHint")}</p> : <>
            <label className="field" htmlFor="ob-chesscom"><span>{t("pilot.chessCom")}</span>
              <input id="ob-chesscom" value={chessCom} onChange={(e) => setChessCom(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={60} />
            </label>
            <label className="field" htmlFor="ob-lichess"><span>{t("pilot.lichess")}</span>
              <input id="ob-lichess" value={lichess} onChange={(e) => setLichess(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={60} />
            </label>
            <p className="muted small field-wide field-note">{t("pilot.accountsHint")}</p>
            </>}
            <label className="field" htmlFor="ob-rating"><span>{t("pilot.rating")} <em className="muted">({t("pilot.optional")})</em></span>
              <input id="ob-rating" type="number" inputMode="numeric" min={100} max={3500} step={50} value={rating} onChange={(e) => setRating(e.target.value)} />
            </label>
            <label className="field" htmlFor="ob-pace"><span>{t("pilot.pace")}</span>
              <select id="ob-pace" value={pace} onChange={(e) => setPace(e.target.value as (typeof PACES)[number])}>
                {PACES.map((p) => <option key={p} value={p}>{t(`pilot.paces.${p}`)}</option>)}
              </select>
            </label>
            <p className="muted small field-wide">{t("pilot.policyHint")}</p>
            <details className="small field-wide" data-testid="onboarding-privacy">
              <summary>{t("pilot.privacy.summary")}</summary>
              <ul className="muted">
                <li>{t("pilot.privacy.stored")}</li>
                <li>{t("pilot.privacy.claude")}</li>
                <li>{t("pilot.privacy.where")}</li>
                <li>{t("pilot.privacy.delete")}</li>
              </ul>
            </details>
            {error && <p className="error field-wide" role="alert">{error}</p>}
            <button className="btn primary field-wide onboard-submit" type="submit" disabled={busy}>{t(offline ? "pilot.startOffline" : "pilot.start")}</button>
          </form>
        ) : (
          <div aria-live="polite">
            <h2>{t(jobIds.length === 0 ? "pilot.offlineTitle" : "pilot.importTitle")}</h2>
            {jobIds.length === 0 && <p data-testid="onboarding-offline-plan">{t("pilot.offlineBody", { count: FIRST_MIN_GAMES })}</p>}
            <ul>
              {jobs.map((job) => (
                <li key={job.id}>
                  {job.sourceType === "lichess" ? "Lichess" : "Chess.com"}: {t(`pilot.jobStatus.${job.status}`, { defaultValue: job.status })}
                  {job.summary ? ` — ${t("pilot.importedCount", { count: job.summary.newCanonicalGames ?? 0 })}` : ""}
                </li>
              ))}
            </ul>
            {!done && jobIds.length > 0 && <p className="muted small">{t("pilot.importWait")}</p>}
            {done && remaining !== null && (
              <p className="small" data-testid="onboarding-analysis">
                {ready ? t("pilot.analysisReady", { count: analysis?.analyzed ?? 0 }) : t("pilot.analysisFirst")}
                {remaining > 0 && <> {t("pilot.analysisRemaining", { count: remaining })}</>}
              </p>
            )}
            {noGames && jobIds.length > 0 && <p className="small" data-testid="onboarding-no-games">{t("pilot.noGamesFound")}</p>}
            {noGames && !ready && <div className="btn-row">
              <button className="btn primary" type="button" onClick={() => goTo("/daily")} data-testid="onboarding-train">{t("pilot.offlineTrain")}</button>
              <button className="btn" type="button" onClick={() => goTo("/import/manual")} data-testid="onboarding-notebook">{t("pilot.offlineNotebook")}</button>
            </div>}
            {noGames && !ready ? null : ready
              ? <button className="btn primary" type="button" onClick={goToDaily} data-testid="onboarding-daily">{t("pilot.continue")}</button>
              : <button className="btn primary" type="button" onClick={onDone} disabled={!done && jobIds.length > 0}>{t("pilot.continueHome")}</button>}
            {!done && jobIds.length > 0 && <button className="btn ghost" type="button" onClick={onDone}>{t("pilot.continueAnyway")}</button>}
          </div>
        )}
      </section>
      </div>
    </main>
  );
}
