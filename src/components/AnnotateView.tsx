import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PlayBoard } from "./PlayBoard";
import { ThinkAloudInput } from "./ThinkAloud";
import {
  coachAnnotation, fetchAnnotList, fetchAnnotation, parseAlternative, saveAnnotation, submitAnnotation,
  type AnnotCoach, type AnnotDraftMark, type AnnotEval, type AnnotList, type AnnotSymbol, type Annotation, type CriticalMoment, type GradedMark,
} from "../api/annotateClient";

const SYMBOLS: AnnotSymbol[] = ["!!", "!", "!?", "?!", "?", "??"];
const EVALS: AnnotEval[] = ["winning", "better", "equal", "worse", "losing"];

/** "Comenta tu partida": what it is, and the recent games to annotate. */
export function AnnotateHome() {
  const { t, i18n } = useTranslation(["annotate", "daily"]);
  const [data, setData] = useState<AnnotList | null>(null);
  useEffect(() => { fetchAnnotList().then(setData).catch(() => setData({ rules: { id: "", minMarks: 2, maxMarks: 10, recommended: [3, 6], maxCritical: 5 }, engine: false, games: [] })); }, []);
  return <div className="page annotate-page" data-testid="annotate-home">
    <h1>{t("title")}</h1>
    <p className="lede">{t("lede")}</p>
    <section className="card">
      <h2>{t("how.title")}</h2>
      <ol className="calc-how">{(t("how.steps", { returnObjects: true }) as string[]).map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="muted small">{t("how.why")}</p>
    </section>
    {data && !data.games.length && <p className="muted">{t("daily:review.empty")} <Link to="/daily">{t("daily:home.syncCta")}</Link></p>}
    <ul className="review-games">{(data?.games ?? []).map(g => <li key={g.id} className="card review-game">
      <div>
        <strong>{t(`daily:review.outcome.${g.outcome}`)}</strong> {g.opponent && <span>{t("daily:review.vs", { name: g.opponent })}</span>}
        <div className="muted small">{new Date(g.startedAt).toLocaleDateString(i18n.language)} · {g.control}{g.rating ? ` · ${g.rating}` : ""} · {t(`color.${g.color}`)}</div>
      </div>
      <div>
        {g.submitted ? <Link className="btn" to={`/annotate/${encodeURIComponent(g.id)}`}>{t("list.seeCorrection")}</Link>
          : <Link className="btn primary" to={`/annotate/${encodeURIComponent(g.id)}`} data-testid={`annotate-open-${g.id}`}>{g.marks ? t("list.continue", { count: g.marks }) : t("list.start")}</Link>}
        {!g.analysed && !g.submitted && <div className="muted small">{t("list.notAnalysed")}</div>}
      </div>
    </li>)}</ul>
  </div>;
}

const emptyMark = (ply: number): AnnotDraftMark => ({ ply, symbol: null, eval: null, thought: "", source: "text", alternativeText: "" });

/** One game: annotate it move by move, hand it in, then read the correction. */
export function AnnotateGame() {
  const { gameId = "" } = useParams();
  const { t } = useTranslation(["annotate", "daily"]);
  const [data, setData] = useState<Annotation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ply, setPly] = useState(0);
  const [marks, setMarks] = useState<Map<number, AnnotDraftMark>>(new Map());
  const [summary, setSummary] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [busy, setBusy] = useState(false);
  const [altErrors, setAltErrors] = useState<Record<number, boolean>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const load = useCallback((d: Annotation) => {
    setData(d);
    setMarks(new Map(d.marks.map(m => [m.ply, { ply: m.ply, symbol: m.symbol, eval: m.eval, thought: m.thought ?? "", source: m.source ?? "text", alternativeText: m.alternative?.text ?? "" }])));
    setSummary(d.summary ?? "");
  }, []);
  useEffect(() => { fetchAnnotation(gameId).then(d => { load(d); setPly(d.submittedAt ? (d.result?.critical.missed[0]?.ply ?? d.marks[0]?.ply ?? 0) : 0); }).catch(e => setError((e as Error).message)); }, [gameId, load]);

  const draft = useCallback(() => ({ marks: [...marks.values()].sort((a, b) => a.ply - b.ply), summary }), [marks, summary]);
  // Autosave a moment after the last change, so nothing written is lost.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (!dirty || !data || data.submittedAt) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setSaveState("saving");
      saveAnnotation(gameId, draft()).then(() => { setSaveState("saved"); setDirty(false); })
        .catch(e => { setSaveState("error"); const err = e as Error & { ply?: number }; if (err.message === "invalid_alternative" && err.ply) setAltErrors(a => ({ ...a, [err.ply!]: true })); });
    }, 1200);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [dirty, data, gameId, draft]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
      if (e.key === "ArrowLeft") setPly(p => Math.max(0, p - 1));
      if (e.key === "ArrowRight") setPly(p => Math.min(data?.plies.length ?? 0, p + 1));
    }
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [data]);

  const result = data?.result ?? null;
  const graded = useMemo(() => new Map((result?.marks ?? []).map(m => [m.ply, m])), [result]);
  const missedByPly = useMemo(() => new Map((result?.critical.missed ?? []).map(m => [m.ply, m])), [result]);
  const criticalByPly = useMemo(() => new Map([...(result?.critical.found ?? []), ...(result?.critical.missed ?? [])].map(m => [m.ply, m])), [result]);

  if (error) return <div className="page"><p>{t(`errors.${error}`, { defaultValue: t("errors.request_failed") })}</p><Link to="/annotate">{t("back")}</Link></div>;
  if (!data) return <div className="page"><p className="muted">{t("loading")}</p></div>;

  const current = ply > 0 ? data.plies[ply - 1] : null;
  const fen = current ? current.fen : data.startFen;
  const mark = marks.get(ply) ?? null;
  const submitted = Boolean(data.submittedAt);
  const count = marks.size;
  const update = (p: number, patch: Partial<AnnotDraftMark>) => {
    setMarks(m => { const next = new Map(m); next.set(p, { ...(next.get(p) ?? emptyMark(p)), ...patch }); return next; });
    setDirty(true); setSaveState("idle");
  };
  const remove = (p: number) => { setMarks(m => { const next = new Map(m); next.delete(p); return next; }); setDirty(true); };
  async function checkAlt(p: number, text: string) {
    if (!text.trim()) { setAltErrors(a => ({ ...a, [p]: false })); return; }
    try { const r = await parseAlternative(gameId, p, text); setAltErrors(a => ({ ...a, [p]: Boolean(r.error) })); } catch { /* ignore */ }
  }
  async function submit() {
    setBusy(true); setSubmitError(null);
    try { const d = await submitAnnotation(gameId, draft()); load(d); setDirty(false); setPly(d.result?.critical.missed[0]?.ply ?? d.result?.critical.found[0]?.ply ?? ply); }
    catch (e) { const err = e as Error & { ply?: number }; if (err.message === "invalid_alternative" && err.ply) { setAltErrors(a => ({ ...a, [err.ply!]: true })); setPly(err.ply); } setSaveState("error"); setSubmitError(err.message); }
    finally { setBusy(false); }
  }
  const opponent = data.game?.opponent;

  // Moves in pairs for the move list.
  const rows: Array<{ n: number; white?: typeof data.plies[number]; black?: typeof data.plies[number] }> = [];
  for (const p of data.plies) {
    let row = rows.find(r => r.n === p.moveNumber);
    if (!row) { row = { n: p.moveNumber }; rows.push(row); }
    row[p.color] = p;
  }
  const moveClass = (p: number) => {
    const classes = ["annot-move"];
    if (p === ply) classes.push("current");
    if (marks.has(p)) classes.push("marked");
    if (missedByPly.has(p)) classes.push("missed");
    else if (criticalByPly.has(p)) classes.push("critical");
    return classes.join(" ");
  };
  const moveLabel = (p: typeof data.plies[number]) => <>{p.san}{marks.get(p.ply)?.symbol ?? ""}</>;

  return <div className="page annotate-page" data-testid="annotate-game">
    <p className="muted small"><Link to="/annotate">{t("title")}</Link>{opponent ? ` · ${t("daily:review.vs", { name: opponent })}` : ""}{data.game ? ` · ${t(`daily:review.outcome.${data.game.outcome}`)}` : ""} · {t(`color.${data.playerColor}`)}</p>
    <h1>{submitted ? t("game.titleCorrected") : t("game.title")}</h1>
    {!submitted && <p className="lede">{t("game.lede")}</p>}
    {submitted && result && <ResultSummary result={result} onJump={setPly} gameId={gameId} coach={data.coach ?? null} />}
    <div className="daily-grid">
      <div className="daily-board">
        <PlayBoard fen={fen} orientation={data.playerColor} disabled readOnly onMove={() => false}
          highlight={current ? { from: current.uci.slice(0, 2), to: current.uci.slice(2, 4) } : undefined} />
        <div className="btn-row annot-nav" role="group" aria-label={t("game.navigation")}>
          <button type="button" className="btn ghost" onClick={() => setPly(0)} disabled={ply === 0} aria-label={t("game.first")}>⏮</button>
          <button type="button" className="btn" onClick={() => setPly(p => Math.max(0, p - 1))} disabled={ply === 0} aria-label={t("game.prev")} data-testid="annot-prev">◀</button>
          <button type="button" className="btn" onClick={() => setPly(p => Math.min(data.plies.length, p + 1))} disabled={ply === data.plies.length} aria-label={t("game.next")} data-testid="annot-next">▶</button>
          <button type="button" className="btn ghost" onClick={() => setPly(data.plies.length)} disabled={ply === data.plies.length} aria-label={t("game.last")}>⏭</button>
        </div>
        <ol className="annot-moves" data-testid="annot-moves">{rows.map(r => <li key={r.n}>
          <span className="muted">{r.n}.</span>
          {r.white ? <button type="button" className={moveClass(r.white.ply)} onClick={() => setPly(r.white!.ply)} data-testid={`annot-ply-${r.white.ply}`}>{moveLabel(r.white)}</button> : <span className="annot-move empty">…</span>}
          {r.black && <button type="button" className={moveClass(r.black.ply)} onClick={() => setPly(r.black!.ply)} data-testid={`annot-ply-${r.black.ply}`}>{moveLabel(r.black)}</button>}
        </li>)}</ol>
      </div>
      <div className="daily-panel">
        {!current ? <div className="card"><p className="muted">{t("game.startHint")}</p></div>
          : submitted ? <MomentCorrection mark={graded.get(ply) ?? null} missed={missedByPly.get(ply) ?? null} critical={criticalByPly.get(ply) ?? null}
              own={marks.get(ply) ?? null} san={current.san} moveNumber={current.moveNumber} color={current.color} mine={current.color === data.playerColor} />
          : <div className="card annot-editor" data-testid="annot-editor">
            <h2>{current.moveNumber}{current.color === "white" ? "." : "…"} {current.san} <span className="muted small">{current.color === data.playerColor ? t("game.yourMove") : t("game.theirMove")}</span></h2>
            {!mark ? <>
              <p className="muted">{t("game.markHint")}</p>
              <button type="button" className="btn primary" onClick={() => update(ply, {})} disabled={count >= data.rules.maxMarks} data-testid="annot-mark">{t("game.mark")}</button>
              {count >= data.rules.maxMarks && <p className="muted small">{t("game.maxReached", { max: data.rules.maxMarks })}</p>}
            </> : <>
              <p className="daily-prompt">{t("game.askSymbol")}</p>
              <div className="btn-row annot-chips" role="group" aria-label={t("game.askSymbol")}>
                {SYMBOLS.map(s => <button key={s} type="button" className={`btn${mark.symbol === s ? " primary" : ""}`} aria-pressed={mark.symbol === s}
                  onClick={() => update(ply, { symbol: mark.symbol === s ? null : s })} title={t(`symbol.${symbolKey(s)}`)} data-testid={`annot-symbol-${symbolKey(s)}`}>{s}</button>)}
              </div>
              <p className="daily-prompt">{t("game.askEval")}</p>
              <div className="btn-row annot-chips" role="group" aria-label={t("game.askEval")}>
                {EVALS.map(v => <button key={v} type="button" className={`btn${mark.eval === v ? " primary" : ""}`} aria-pressed={mark.eval === v}
                  onClick={() => update(ply, { eval: mark.eval === v ? null : v })} data-testid={`annot-eval-${v}`}>{t(`eval.${v}`)}</button>)}
              </div>
              <ThinkAloudInput key={`think-${ply}`} value={mark.thought} onChange={v => update(ply, { thought: v })} onSourceChange={s => update(ply, { source: s })}
                label={t("game.askThought")} hint={t("game.thoughtHint")} placeholder={t("game.thoughtPlaceholder")} />
              <label className="daily-prompt" htmlFor="annot-alt">{t("game.askAlternative")}</label>
              <input id="annot-alt" className="mono" type="text" maxLength={40} value={mark.alternativeText} placeholder={t("game.alternativePlaceholder")}
                onChange={e => { update(ply, { alternativeText: e.target.value }); setAltErrors(a => ({ ...a, [ply]: false })); }}
                onBlur={e => void checkAlt(ply, e.target.value)} data-testid="annot-alt" />
              {altErrors[ply] && <p className="error small" role="alert">{t("game.alternativeInvalid")}</p>}
              <div className="btn-row">
                <button type="button" className="btn ghost" onClick={() => remove(ply)} data-testid="annot-unmark">{t("game.unmark")}</button>
                {ply < data.plies.length && <button type="button" className="btn" onClick={() => setPly(p => p + 1)}>{t("game.next")} ▶</button>}
              </div>
            </>}
          </div>}
      </div>
    </div>
    {!submitted && <section className="card annot-submit" data-testid="annot-submit-card">
      <h2>{t("submit.title")}</h2>
      <p>{t("submit.count", { count, min: data.rules.recommended[0], max: data.rules.recommended[1] })}</p>
      {count > 0 && <p className="small">{[...marks.values()].sort((a, b) => a.ply - b.ply).map(m => {
        const p = data.plies[m.ply - 1];
        return <button key={m.ply} type="button" className="btn ghost small annot-jump" onClick={() => setPly(m.ply)}>{p.moveNumber}{p.color === "white" ? "." : "…"}{p.san}{m.symbol ?? ""}</button>;
      })}</p>}
      <label className="daily-prompt" htmlFor="annot-summary">{t("submit.askSummary")}</label>
      <textarea id="annot-summary" rows={3} maxLength={1500} value={summary} placeholder={t("submit.summaryPlaceholder")}
        onChange={e => { setSummary(e.target.value); setDirty(true); setSaveState("idle"); }} data-testid="annot-summary" />
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={busy || count < data.rules.minMarks || !data.analysed || !data.engine} onClick={() => void submit()} data-testid="annot-submit">
          {busy ? t("submit.checking") : t("submit.cta")}
        </button>
        <span className="muted small" aria-live="polite">{saveState === "saving" ? t("submit.saving") : saveState === "saved" ? t("submit.saved") : saveState === "error" ? t("submit.saveError") : ""}</span>
      </div>
      {count < data.rules.minMarks && <p className="muted small">{t("submit.needMore", { min: data.rules.minMarks })}</p>}
      {!data.analysed && <p className="muted small">{t("submit.notAnalysed")}</p>}
      {!data.engine && <p className="muted small">{t("errors.engine_unavailable")}</p>}
      {busy && <p className="muted small">{t("submit.checkingHint")}</p>}
      {submitError && <p className="error small" role="alert">{t(`errors.${submitError}`, { defaultValue: t("errors.request_failed") })}</p>}
    </section>}
  </div>;
}

function symbolKey(s: AnnotSymbol) {
  return ({ "!!": "brilliant", "!": "good", "!?": "interesting", "?!": "dubious", "?": "mistake", "??": "blunder" } as const)[s];
}

/** The correction at a glance: critical moments found, signs, evaluations, better moves; the habit; the coach. */
function ResultSummary({ result, onJump, gameId, coach: initial }: { result: NonNullable<Annotation["result"]>; onJump: (ply: number) => void; gameId: string; coach: AnnotCoach | null }) {
  const { t, i18n } = useTranslation(["annotate", "daily"]);
  const [coach, setCoach] = useState<AnnotCoach | null>(initial);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const ask = () => { setState("loading"); coachAnnotation(gameId, i18n.language).then(r => { setCoach(r.coach); setState("idle"); }).catch(() => setState("error")); };
  const c = result.checks;
  const moveName = (m: CriticalMoment) => `${m.moveNumber ?? "?"}. ${m.played ?? ""}`;
  return <section className="card annot-result" data-testid="annot-result">
    <ul className="annot-scores">
      <li data-testid="annot-score-critical"><strong>{c.critical.ok}/{c.critical.of}</strong> {t("result.critical")}</li>
      {c.symbols.of > 0 && <li><strong>{c.symbols.ok}/{c.symbols.of}</strong> {t("result.symbols")}</li>}
      {c.evaluation.of > 0 && <li><strong>{c.evaluation.ok}/{c.evaluation.of}</strong> {t("result.evaluation")}{c.evaluation.optimistic > 0 ? ` · ${t("result.optimistic", { count: c.evaluation.optimistic })}` : ""}</li>}
      {c.alternatives.of > 0 && <li><strong>{c.alternatives.ok}/{c.alternatives.of}</strong> {t("result.alternatives")}</li>}
    </ul>
    {result.critical.missed.length > 0 && <p>{t("result.missedList")}{" "}
      {result.critical.missed.map(m => <button key={m.ply} type="button" className="btn ghost small annot-jump missed" onClick={() => onJump(m.ply)}>{moveName(m)}</button>)}</p>}
    {result.critical.total === 0 && <p className="muted">{t("result.noCritical")}</p>}
    <p><strong>{t("result.habitTitle")}</strong> {t(`habit.${result.habit}`)}</p>
    {result.queued > 0 && <p className="muted small" data-testid="annot-queued">{t("result.queued", { count: result.toReview.length })}</p>}
    <div className="annot-coach">
      {coach?.status === "ok" && coach.text
        ? <><h3 className="small muted">{t("result.coachTitle")}</h3><p data-testid="annot-coach-text">{coach.text}</p></>
        : state === "loading" ? <p className="muted small" aria-live="polite">{t("daily:explain.loading")}</p>
        : <>
          <button type="button" className="btn" onClick={ask} data-testid="annot-coach-ask">{t("result.coachAsk")}</button>
          {coach && coach.status !== "ok" && <p className="muted small">{t(`daily:explain.status.${coach.status}`, { defaultValue: t("daily:explain.status.unavailable") })}</p>}
          {state === "error" && <p className="muted small">{t("daily:explain.status.unavailable")}</p>}
        </>}
    </div>
  </section>;
}

/** The correction of one move: your annotation against the engine, or a critical moment you did not mark. */
function MomentCorrection({ mark, missed, critical, own, san, moveNumber, color, mine }: {
  mark: GradedMark | null; missed: CriticalMoment | null; critical: CriticalMoment | null; own: AnnotDraftMark | null;
  san: string; moveNumber: number; color: "white" | "black"; mine: boolean;
}) {
  const { t } = useTranslation("annotate");
  const ok = (v: boolean | null | undefined) => (v === true ? "✓" : v === false ? "✗" : "·");
  const title = `${moveNumber}${color === "white" ? "." : "…"} ${san}`;
  return <div className="card annot-correction" data-testid="annot-correction">
    <h2>{title} <span className="muted small">{mine ? t("game.yourMove") : t("game.theirMove")}</span></h2>
    {missed && <div className="annot-missed" data-testid="annot-missed">
      <p><strong>{t("correction.missedTitle")}</strong> {t("correction.missedBody")}</p>
      {missed.refutation.length > 0 && <p className="mono">{t("correction.refutation", { line: missed.refutation.join(" ") })}</p>}
      {missed.bestLine.length > 0 && <p className="mono">{t("correction.best", { line: missed.bestLine.join(" ") })}</p>}
    </div>}
    {mark ? <>
      {critical && !missed && <p className="annot-found">✓ {t("correction.foundCritical")}</p>}
      <ul className="think-checks">
        <li>{ok(mark.symbolOk)} {t("correction.symbol", { yours: mark.symbol ?? "—", engine: mark.quality ? t(`quality.${mark.quality}`) : "—" })}</li>
        <li>{ok(mark.evaluation.ok)} {t("correction.eval", { yours: mark.eval ? t(`eval.${mark.eval}`) : "—", engine: mark.engineEval ? t(`eval.${mark.engineEval}`) : "—" })}
          {mark.evaluation.direction && <span className="muted"> · {t(`correction.${mark.evaluation.direction}`)}</span>}</li>
        {mark.alternative && <li>{ok(mark.alternative.ok)} {mark.alternative.sameAsPlayed ? t("correction.altSame", { move: mark.alternative.san })
          : t("correction.alt", { move: mark.alternative.san, quality: mark.alternative.quality ? t(`quality.${mark.alternative.quality}`) : "—" })}</li>}
      </ul>
      {mark.bestIsPlayed ? <p className="muted">{t("correction.playedWasBest")}</p>
        : mark.bestLine.length > 0 && <p className="mono">{t("correction.best", { line: mark.bestLine.join(" ") })}</p>}
      {own?.thought && <><h3 className="small muted">{t("correction.yourThought")}</h3><blockquote className="think-quote">{own.thought}</blockquote></>}
    </> : !missed && <p className="muted">{critical ? t("correction.foundNearby") : t("correction.notMarked")}</p>}
  </div>;
}
