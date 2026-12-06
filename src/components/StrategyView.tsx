import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PlayBoard } from "./PlayBoard";
import { explainStrategyExample, fetchStrategy, type StrategyExample, type StrategySummary, type StrategyTheme } from "../api/strategyClient";
import { startDailySession } from "../api/dailyClient";

const num = (v: number | null, locale: string) => (v ?? 0).toLocaleString(locale, { maximumFractionDigits: 1 });
const pawns = (cp: number, locale: string) => (cp / 100).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** One checked sentence about what the played move changed on the board, from the theme's facts. */
function CheckedFact({ themeId, ex }: { themeId: string; ex: StrategyExample }) {
  const { t } = useTranslation("strategy");
  const f = ex.facts; const out: string[] = [];
  if (themeId === "king-safety" && f.shelter.played !== null && f.shelter.best !== null && f.shelter.played < f.shelter.best)
    out.push(t("fact.shelter", { played: f.shelter.played, best: f.shelter.best }));
  if (f.newHoles.length) out.push(t("fact.holes", { list: f.newHoles.join(", ") }));
  if (f.newIsolated.length) out.push(t("fact.isolated", { list: f.newIsolated.join(", ") }));
  if (f.mobility.played !== null && f.mobility.best !== null && f.mobility.best - f.mobility.played >= 3)
    out.push(t("fact.mobility", { played: f.mobility.played, best: f.mobility.best }));
  if (!out.length) return null;
  return <p className="small" data-testid="strategy-fact">{out.join(" ")}</p>;
}

function ExampleCard({ theme, ex }: { theme: StrategyTheme; ex: StrategyExample }) {
  const { t, i18n } = useTranslation("strategy");
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const ask = () => {
    setState("loading");
    explainStrategyExample(ex.gameId, ex.ply, i18n.language).then(r => { setText(r.llm.text); setStatus(r.llm.status); setState("idle"); }).catch(() => setState("error"));
  };
  return <div className="strategy-example" data-testid="strategy-example">
    <div className="strategy-board"><PlayBoard fen={ex.fen} orientation={ex.color} disabled onMove={() => false} /></div>
    <div>
      <p className="muted small"><Link to={`/games/${ex.gameId}`}>{t("example.where", { n: ex.moveNumber })}</Link> · {t("example.cost", { pawns: pawns(ex.lossCp, i18n.language) })}</p>
      <p>{t("example.played", { move: ex.playedSan })}</p>
      <p>{t("example.better")} <span className="mono">{ex.bestLine.join(" ")}</span></p>
      <CheckedFact themeId={theme.id} ex={ex} />
      {text ? <div className="card drill-explain"><h3 className="small muted">{t("example.coach")}</h3><p data-testid="strategy-explain">{text}</p></div>
        : state === "loading" ? <p className="muted small" aria-live="polite">{t("example.loading")}</p>
        : <>
          <button type="button" className="btn" onClick={ask} data-testid="strategy-explain-ask">{t("example.ask")}</button>
          {status && status !== "ok" && <p className="muted small">{t(`daily:explain.status.${status}`, { defaultValue: t("daily:explain.status.unavailable") })}</p>}
          {state === "error" && <p className="muted small">{t("daily:explain.status.unavailable")}</p>}
        </>}
    </div>
  </div>;
}

function ThemeLesson({ theme, highlight }: { theme: StrategyTheme; highlight: boolean }) {
  const { t, i18n } = useTranslation("strategy");
  const [i, setI] = useState(0);
  const principles = t(`theme.${theme.id}.principles`, { returnObjects: true }) as string[];
  const questions = t(`theme.${theme.id}.questions`, { returnObjects: true }) as string[];
  const ex = theme.examples[i];
  return <article className={`card strategy-theme${highlight ? " strategy-focus" : ""}`} data-testid={`strategy-theme-${theme.id}`}>
    <h2>{t(`theme.${theme.id}.name`)} {highlight && <span className="badge badge-medium">{t("focusBadge")}</span>}</h2>
    <p className="muted small">{theme.errors
      ? t("theme.evidence", { count: theme.errors, games: theme.games, per100: num(theme.per100, i18n.language) })
      : t("theme.none")}</p>
    <p>{t(`theme.${theme.id}.idea`)}</p>
    <h3>{t("lesson.principles")}</h3>
    <ul>{Array.isArray(principles) && principles.map((p) => <li key={p}>{p}</li>)}</ul>
    <h3>{t("lesson.questions")}</h3>
    <ul>{Array.isArray(questions) && questions.map((q) => <li key={q}>{q}</li>)}</ul>
    {ex && <>
      <h3>{t("example.title", { n: i + 1, total: theme.examples.length })}</h3>
      <ExampleCard key={`${ex.gameId}-${ex.ply}`} theme={theme} ex={ex} />
      {theme.examples.length > 1 && <div className="btn-row">
        <button type="button" className="btn ghost" disabled={i === 0} onClick={() => setI(i - 1)}>{t("example.prev")}</button>
        <button type="button" className="btn ghost" disabled={i >= theme.examples.length - 1} onClick={() => setI(i + 1)} data-testid="strategy-next">{t("example.next")}</button>
      </div>}
    </>}
  </article>;
}

export function StrategyView() {
  const { t, i18n } = useTranslation("strategy");
  const navigate = useNavigate();
  const [data, setData] = useState<StrategySummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchStrategy().then(setData).catch(() => setFailed(true)); }, []);
  async function practise() { setBusy(true); try { const s = await startDailySession(); navigate(`/daily/session/${s.id}`); } finally { setBusy(false); } }
  if (failed) return <div className="page"><h1>{t("title")}</h1><p className="muted">{t("failed")}</p></div>;
  if (!data) return <div className="page"><h1>{t("title")}</h1></div>;
  const ordered = [...data.themes].sort((a, b) => (b.id === data.focus ? 1 : 0) - (a.id === data.focus ? 1 : 0) || b.errors - a.errors);
  const practice = data.themes.reduce((n, th) => n + (th.errors >= data.rules.minThemeErrors ? th.practicePositions : 0), 0);
  return <div className="page" data-testid="strategy-view">
    <h1>{t("title")}</h1>
    <p className="lede">{t("lede")}</p>
    <section className="card">
      <p>{t("summary", { quiet: data.quietDecisions, games: data.games, errors: data.strategicErrors, per100: num(data.per100, i18n.language) })}</p>
      {!data.enough && <p className="muted small" data-testid="strategy-not-enough">{t("notEnough", { need: data.rules.minQuietDecisions })}</p>}
      {data.focus && <p data-testid="strategy-focus"><strong>{t("focus", { name: t(`theme.${data.focus}.name`) })}</strong></p>}
      <p className="muted small">{t("method", { min: pawns(data.rules.minLossCp, i18n.language), max: pawns(data.rules.maxLossCp, i18n.language) })}</p>
      {practice > 0 && <div className="btn-row"><button type="button" className="btn primary" disabled={busy} onClick={() => void practise()} data-testid="strategy-practise">{t("practise", { count: practice })}</button></div>}
    </section>
    {ordered.map((th) => <ThemeLesson key={th.id} theme={th} highlight={th.id === data.focus} />)}
  </div>;
}
