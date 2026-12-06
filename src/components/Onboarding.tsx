import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { fetchJobs, updateIdentity } from "../api/gamesClient";
import { startOnboardingImport } from "../api/sessionClient";
import { fetchPatterns } from "../api/patternsClient";
import type { ImportJob } from "../types/games";

const TERMINAL = new Set(["completed", "completed_with_errors", "failed", "cancelled", "awaiting_review"]);
const PACES = ["blitz", "rapid", "classical"] as const;

export function Onboarding({ displayName: initialName, onDone }: { displayName: string; onDone: () => void }) {
  const { t } = useTranslation(["common", "errors"]);
  const [displayName, setDisplayName] = useState(initialName);
  const [chessCom, setChessCom] = useState("");
  const [lichess, setLichess] = useState("");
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
    if (!chessCom.trim() && !lichess.trim()) return setError(t("pilot.needAccount"));
    setBusy(true);
    try {
      await updateIdentity({
        displayName: displayName.trim(),
        chessComUsernames: chessCom.trim() ? [chessCom.trim()] : [],
        lichessUsernames: lichess.trim() ? [lichess.trim()] : [],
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

  return (
    <main className="container">
      <section className="card onboarding" data-testid="pilot-onboarding">
        <h1>{t("pilot.welcomeTitle")}</h1>
        <p className="muted">{t("pilot.welcomeBody")}</p>
        {jobIds === null ? (
          <form onSubmit={submit} className="stack">
            <label>{t("pilot.displayName")}
              <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={60} />
            </label>
            <label>{t("pilot.chessCom")}
              <input value={chessCom} onChange={(e) => setChessCom(e.target.value)} autoComplete="off" maxLength={60} />
            </label>
            <label>{t("pilot.lichess")}
              <input value={lichess} onChange={(e) => setLichess(e.target.value)} autoComplete="off" maxLength={60} />
            </label>
            <label>{t("pilot.rating")}
              <input type="number" min={100} max={3500} step={50} value={rating} onChange={(e) => setRating(e.target.value)} />
            </label>
            <label>{t("pilot.pace")}
              <select value={pace} onChange={(e) => setPace(e.target.value as (typeof PACES)[number])}>
                {PACES.map((p) => <option key={p} value={p}>{t(`pilot.paces.${p}`)}</option>)}
              </select>
            </label>
            <p className="muted small">{t("pilot.policyHint")}</p>
            <details className="small" data-testid="onboarding-privacy">
              <summary>{t("pilot.privacy.summary")}</summary>
              <ul className="muted">
                <li>{t("pilot.privacy.stored")}</li>
                <li>{t("pilot.privacy.claude")}</li>
                <li>{t("pilot.privacy.where")}</li>
                <li>{t("pilot.privacy.delete")}</li>
              </ul>
            </details>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary" type="submit" disabled={busy}>{t("pilot.start")}</button>
          </form>
        ) : (
          <div aria-live="polite">
            <h2>{t("pilot.importTitle")}</h2>
            {jobIds.length === 0 && <p className="muted">{t("pilot.importNone")}</p>}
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
            {ready
              ? <button className="btn primary" type="button" onClick={goToDaily} data-testid="onboarding-daily">{t("pilot.continue")}</button>
              : <button className="btn primary" type="button" onClick={onDone} disabled={!done && jobIds.length > 0}>{t("pilot.continueHome")}</button>}
            {!done && jobIds.length > 0 && <button className="btn ghost" type="button" onClick={onDone}>{t("pilot.continueAnyway")}</button>}
          </div>
        )}
      </section>
    </main>
  );
}
