import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchOpenings, formatLine, lichessLineUrl, type OpeningGap, type OpeningGroup, type OpeningsSummary } from "../api/openingsClient";

const pct = (value: number) => Math.round(value * 100);
const pawns = (cp: number | null) => (cp === null ? "—" : `${cp > 0 ? "+" : ""}${(cp / 100).toFixed(1)}`);

/** First-move keys ("1.d4", "1.e4 g6") are chess notation; families have translated names. */
function useGroupName() {
  const { t } = useTranslation("openings");
  return (level: string, id: string) => (level === "first" ? id : t(`families.${id}`, { defaultValue: id }));
}

function GapCard({ gap }: { gap: OpeningGap }) {
  const { t } = useTranslation("openings");
  const name = useGroupName();
  const rec = gap.recommendation;
  const title = gap.color === "black" ? t("gap.titleBlack", { name: name(gap.level, gap.id) }) : t("gap.titleWhite", { name: name(gap.level, gap.id) });
  return <article className="card" data-testid={`opening-gap-${gap.color}-${gap.id}`}>
    <h3>{title}</h3>
    <p>{t("gap.evidence", { bad: gap.bad, n: gap.n, rate: pct(gap.badRate), usual: pct(gap.colorBadRate), move: 13 })}</p>
    {gap.children.length > 0 && <ul>{gap.children.map((c) => <li key={c.id}>{t("gap.child", { name: name("family", c.id), bad: c.bad, n: c.n, rate: pct(c.badRate) })}</li>)}</ul>}
    <section className="callout" data-testid="opening-recommendation">
      <strong>{t("rec.heading")}</strong>
      {rec.line ? <>
        <p><strong>{t(`rec.names.${rec.id}`)}</strong> <span className="mono">{formatLine(rec.line)}</span></p>
        <p className="small">{rec.basis === "repertoire" && rec.related
          ? t("rec.whyRepertoire", { move: `1...${rec.related}` })
          : t("rec.whyDefault")}</p>
        <a className="btn" href={lichessLineUrl(rec.line)} target="_blank" rel="noreferrer">{t("rec.study")}</a>
      </> : <p>{t("rec.mainLine", { name: name(gap.level, gap.id) })}</p>}
    </section>
    {gap.practicePositions > 0 && <p className="small">{t("gap.practice", { count: gap.practicePositions })} <Link to="/daily">{t("gap.toDaily")}</Link></p>}
    {gap.examples.length > 0 && <details><summary>{t("gap.examples")}</summary>
      <ul>{gap.examples.map((ex) => <li key={ex.gameId}><Link to={`/games/${ex.gameId}`}>{t("gap.example", { eval: pawns(ex.evalCp), outcome: t(`outcome.${ex.outcome}`) })}</Link></li>)}</ul>
    </details>}
  </article>;
}

function GroupTable({ groups, color }: { groups: OpeningGroup[]; color: "white" | "black" }) {
  const { t } = useTranslation("openings");
  const name = useGroupName();
  // Each first-moves group, followed by the families played after it (groups arrive sorted by game count).
  const own = groups.filter((g) => g.color === color);
  const firsts = own.filter((g) => g.level === "first");
  const rows = [...firsts.flatMap((f) => [f, ...own.filter((g) => g.level === "family" && g.parentKey === f.id)]),
    ...own.filter((g) => g.level === "family" && !firsts.some((f) => f.id === g.parentKey))];
  if (!rows.length) return null;
  return <section>
    <h3>{t(`table.${color}`)}</h3>
    <div className="table-scroll"><table className="weekly-table">
      <thead><tr><th>{t("table.opening")}</th><th>{t("table.games")}</th><th>{t("table.score")}</th><th>{t("table.median")}</th><th>{t("table.bad")}</th></tr></thead>
      <tbody>{rows.map((g) => <tr key={`${g.level}-${g.id}`} className={g.isGap ? "row-flag" : undefined}>
        <td>{g.level === "family" ? <span className="muted">↳ </span> : null}{name(g.level, g.id)}</td>
        <td className="mono">{g.n}</td><td className="mono">{g.scorePct === null ? "—" : `${g.scorePct}%`}</td>
        <td className="mono">{pawns(g.medianEvalCp)}</td><td className="mono">{pct(g.badRate)}%</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

export function OpeningsView() {
  const { t } = useTranslation("openings");
  const [summary, setSummary] = useState<OpeningsSummary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true; let poll: ReturnType<typeof setTimeout>;
    async function refresh() {
      let delay = 30000;
      try { const data = await fetchOpenings(); if (live) { setSummary(data); setError(false); } if (data.job.status === "running") delay = 3000; }
      catch { if (live) setError(true); }
      if (live) poll = setTimeout(refresh, delay);
    }
    void refresh(); return () => { live = false; clearTimeout(poll); };
  }, []);
  const running = summary?.job.status === "running";
  const minGames = summary?.rules.minGames ?? 8;
  return <div className="page" data-testid="openings-page">
    <h1>{t("title")}</h1>
    <p className="lede">{t("lede")}</p>
    {error && <p role="alert">{t("errors.connection")}</p>}
    {summary && <>
      <p className="muted">{t("coverage", { evaluated: summary.evaluatedGames, eligible: summary.eligibleGames ?? summary.evaluatedGames })}</p>
      {running && <p role="status">{t("progress", { done: summary.job.completed, total: summary.job.total })}</p>}
      {summary.job.error === "engine_unavailable" && <p role="alert">{t("errors.engine")}</p>}
      <h2>{t("gapsTitle")}</h2>
      {summary.gaps.length
        ? <div className="practice-cards">{summary.gaps.map((gap) => <GapCard key={`${gap.color}-${gap.id}`} gap={gap} />)}</div>
        : <p data-testid="openings-no-gaps">{summary.evaluatedGames < minGames * 2 ? t("notEnough", { min: minGames }) : t("noGaps")}</p>}
      <h2>{t("table.title")}</h2>
      <GroupTable groups={summary.groups} color="white" />
      <GroupTable groups={summary.groups} color="black" />
      <details className="muted"><summary>{t("method.title")}</summary>
        <p>{t("method.body", { move: 13, bad: pawns(summary.rules.badEvalCp), min: summary.rules.minGames, rate: pct(summary.rules.minRate), excess: pct(summary.rules.minExcess) })}</p>
      </details>
    </>}
  </div>;
}
