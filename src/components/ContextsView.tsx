import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchContexts, type ContextRow, type ContextsSummary, type WeakContext } from "../api/contextsClient";

const pct = (value: number) => Math.round(value * 100);
const pawns = (cp: number, locale: string) => (cp / 100).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function WeakCard({ weak, baseRate }: { weak: WeakContext; baseRate: number }) {
  const { t, i18n } = useTranslation("contexts");
  return <article className="card" data-testid={`context-weak-${weak.id}`}>
    <h3>{t(`context.${weak.id}.name`)}</h3>
    <p>{t("weak.evidence", { rate: pct(weak.rate), errors: weak.errors, decisions: weak.decisions, games: weak.games, usual: pct(baseRate) })}</p>
    <p className="small">{t("weak.share", { share: pct(weak.errorShare) })}</p>
    <section className="callout" data-testid="context-advice">
      <strong>{t("weak.advice")}</strong>
      <p>{t(`context.${weak.id}.advice`)}</p>
      {weak.practicePositions > 0 && <p className="small">{t("weak.practice", { count: weak.practicePositions })} <Link className="btn" to="/daily">{t("weak.toDaily")}</Link></p>}
      {weak.id === "opening" && <p className="small"><Link to="/openings">{t("weak.toOpenings")}</Link></p>}
    </section>
    {weak.examples.length > 0 && <details><summary>{t("weak.examples")}</summary>
      <ul>{weak.examples.map((ex) => <li key={`${ex.gameId}-${ex.ply}`}><Link to={`/games/${ex.gameId}`}>
        {ex.missedMate
          ? t("weak.exampleMate", { n: ex.moveNumber })
          : t("weak.example", { n: ex.moveNumber, loss: pawns(ex.lossCp ?? 0, i18n.language) })}
        {ex.referenceSan ? ` · ${t("weak.best", { move: ex.referenceSan })}` : ""}
      </Link></li>)}</ul>
    </details>}
  </article>;
}

function DimensionTable({ id, contexts, baseRate }: { id: string; contexts: ContextRow[]; baseRate: number }) {
  const { t } = useTranslation("contexts");
  const rows = contexts.filter((c) => c.decisions > 0);
  if (!rows.length) return null;
  return <section data-testid={`context-dimension-${id}`}>
    <h3>{t(`dimension.${id}`)}</h3>
    <div className="table-scroll"><table className="weekly-table">
      <thead><tr><th>{t("table.context")}</th><th>{t("table.decisions")}</th><th>{t("table.games")}</th><th>{t("table.rate")}</th><th>{t("table.vsUsual")}</th></tr></thead>
      <tbody>{rows.map((c) => <tr key={c.id} data-testid={`context-row-${c.id}`}
        className={c.isWeak ? "row-flag" : c.lowSample ? "muted" : undefined}>
        <td>{t(`context.${c.id}.name`)}{c.lowSample && <> <span className="badge" data-testid="context-low-sample">{t("table.lowSample")}</span></>}</td>
        <td className="mono">{c.decisions}</td><td className="mono">{c.games}</td>
        <td className="mono">{c.lowSample ? "—" : `${pct(c.rate)}%`}</td>
        <td className="mono">{c.lowSample || c.ratio === null || baseRate === 0 ? "—" : `×${c.ratio.toFixed(1)}`}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

export function ContextsView() {
  const { t, i18n } = useTranslation("contexts");
  const [summary, setSummary] = useState<ContextsSummary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    fetchContexts().then((data) => { if (live) setSummary(data); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, []);
  return <div className="page" data-testid="contexts-page">
    <h1>{t("title")}</h1>
    <p className="lede">{t("lede")}</p>
    {error && <p role="alert">{t("errors.connection")}</p>}
    {summary && <>
      <p className="muted">{t("coverage", { decisions: summary.decisions, games: summary.games, rate: pct(summary.baseRate), loss: pawns(summary.rules.lossCp, i18n.language) })}</p>
      {summary.games > 0 && summary.gamesWithClock === 0 && <p className="muted small" data-testid="contexts-no-clock">{t("noClock")}</p>}
      <h2>{t("weakTitle")}</h2>
      {summary.weak.length
        ? <div className="practice-cards">{summary.weak.map((w) => <WeakCard key={w.id} weak={w} baseRate={summary.baseRate} />)}</div>
        : <p data-testid="contexts-no-weak">{summary.decisions < summary.rules.minDecisions * 3 ? t("notEnough") : t("noWeak")}</p>}
      <h2>{t("table.title")}</h2>
      {summary.dimensions.map((d) => <DimensionTable key={d.id} id={d.id} contexts={d.contexts} baseRate={summary.baseRate} />)}
      <details className="muted"><summary>{t("method.title")}</summary>
        <p>{t("method.body", { loss: pawns(summary.rules.lossCp, i18n.language), decisions: summary.rules.minDecisions, games: summary.rules.minGames,
          errors: summary.rules.minErrors, ratio: summary.rules.minRatio, excess: pct(summary.rules.minExcess) })}</p>
        <p>{t("method.overlap")}</p>
      </details>
    </>}
  </div>;
}
