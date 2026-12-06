import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchFirstFinding, startFirstSession, type FirstFinding as Finding } from "../api/dailyClient";

/**
 * The first thing a new player sees after onboarding: one finding from their own games, why it matters, a tentative
 * hypothesis and three of their own positions. When there is not enough evidence it says so plainly.
 */
export function FirstFinding() {
  const { t } = useTranslation(["daily", "patterns"]);
  const navigate = useNavigate();
  const [finding, setFinding] = useState<Finding | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () => fetchFirstFinding().then(f => { if (!stop) setFinding(f); return f; }).catch(() => null);
    void load();
    // While the analysis is still running, the finding can change: refresh every few seconds.
    const timer = setInterval(() => { void load().then(f => { if (f && f.job?.status !== "running") clearInterval(timer); }); }, 5000);
    return () => { stop = true; clearInterval(timer); };
  }, []);
  async function start() {
    setBusy(true); setError(null);
    try { const s = await startFirstSession(); navigate(`/daily/session/${s.id}`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (!finding) return <div className="page"><p className="muted">{t("first.loading")}</p></div>;
  const running = finding.job?.status === "running";
  const later = <p className="btn-row"><Link className="btn primary" to="/daily">{t("first.toDaily")}</Link></p>;

  if (finding.status !== "ok") return <div className="page first-finding" data-testid="first-finding">
    <h1>{t("first.title")}</h1>
    <section className="card">
      <p className="lede">{finding.status === "not_enough"
        ? t("first.notEnough", { analyzed: finding.analyzedGames, min: finding.rules.minGames })
        : t("first.noPattern", { analyzed: finding.analyzedGames })}</p>
      {running && <p className="muted small" aria-live="polite">{t("first.stillAnalysing")}</p>}
      {later}
    </section>
  </div>;

  const p = finding.pattern; const h = finding.hypothesis;
  const done = finding.first?.sessionId;
  return <div className="page first-finding" data-testid="first-finding">
    <h1>{t("first.title")}</h1>
    <section className="card">
      <p className="lede" data-testid="first-headline">{t("first.headline", { count: finding.analyzedGames })}</p>
      <h2>{t(`patterns:catalog.${p.id}.title`)}</h2>
      <p data-testid="first-evidence">{t("first.evidence", { errors: p.errors, games: p.games })}
        {p.shareOfMistakes !== null && <> {t("first.share", { share: p.shareOfMistakes })}</>}</p>
      <p className="muted">{t(`patterns:catalog.${p.id}.observation`)}</p>
      <h3>{t("first.whyTitle")}</h3>
      <p>{t("first.why")}</p>
      <h3>{t("first.hypothesisTitle")}</h3>
      <p data-testid="first-hypothesis">{t(`first.hypothesis.${h.category}`, { direct: h.evidence.direct, elsewhere: h.evidence.elsewhere, withReply: h.evidence.withReply })}</p>
      <p className="muted small">{t("first.caveat")}</p>
      <h3>{t("first.planTitle")}</h3>
      <p>{t("first.plan", { count: finding.positions.length })}</p>
      {error && <p className="error">{t("first.error")}</p>}
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void start()} data-testid="first-start">{done ? t("first.again") : t("first.start")}</button>
        <Link className="btn ghost" to="/daily">{t("first.skip")}</Link>
      </div>
      {running && <p className="muted small" aria-live="polite">{t("first.stillAnalysing")}</p>}
    </section>
  </div>;
}
