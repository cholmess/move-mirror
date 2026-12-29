import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Chess } from "chess.js";
import { PlayBoard } from "./PlayBoard";
import {
  coachCalc, fetchCalc, fetchCalcSession, finishCalc, openCalcPosition, parseCalcLine, startCalc, submitCalcTree,
  type CalcEval, type CalcOverview, type CalcPosition, type CalcSession, type ParsedLine,
} from "../api/calcClient";

const EVALS: CalcEval[] = ["winning", "better", "equal", "worse", "losing"];

/** "Cálculo serio": what it is, this week's count, and the start button. */
export function CalcHome() {
  const { t, i18n } = useTranslation("daily");
  const navigate = useNavigate();
  const [data, setData] = useState<CalcOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { fetchCalc().then(setData).catch(() => setError("request_failed")); }, []);
  async function start() {
    setBusy(true); setError(null);
    try { const s = await startCalc(); navigate(`/calc/${s.id}`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="page calc-page" data-testid="calc-home">
    <h1>{t("calc.title")}</h1>
    <p className="lede">{t("calc.lede")}</p>
    <section className="card">
      <h2>{t("calc.how.title")}</h2>
      <ol className="calc-how">{(t("calc.how.steps", { returnObjects: true }) as string[]).map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="muted small">{t("calc.how.why")}</p>
    </section>
    {data && <section className="card" data-testid="calc-week">
      <p><strong>{t("calc.week", { done: Math.min(data.week.done, data.week.target), target: data.week.target })}</strong></p>
      {!data.engine ? <p className="muted">{t("calc.errors.engine_unavailable")}</p>
        : <div className="btn-row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void start()} data-testid="calc-start">
            {data.active ? t("calc.continue", { done: data.active.graded, total: data.active.total }) : t("calc.start")}
          </button>
        </div>}
      {error && <p className="muted small" role="alert">{t(`calc.errors.${error}`, { defaultValue: t("calc.errors.request_failed") })}</p>}
    </section>}
    {data && data.history.length > 0 && <section className="card">
      <h2>{t("calc.history.title")}</h2>
      <table className="calc-history"><thead><tr><th>{t("calc.history.date")}</th><th>{t("calc.check.candidates.short")}</th><th>{t("calc.check.defence.short")}</th><th>{t("calc.check.evaluation.short")}</th><th>{t("calc.check.decision.short")}</th></tr></thead>
        <tbody>{data.history.map(h => <tr key={h.id}>
          <td><Link to={`/calc/${h.id}`}>{new Date(h.at).toLocaleDateString(i18n.language)}</Link></td>
          <td>{h.checks.candidates}/{h.graded}</td><td>{h.checks.defence}/{h.graded}</td><td>{h.checks.evaluation}/{h.graded}</td><td>{h.checks.decision}/{h.graded}</td>
        </tr>)}</tbody></table>
      <p className="muted small">{t("calc.history.note")}</p>
    </section>}
  </div>;
}

/** One session: write the tree for each position, then see it corrected against the engine's tree. */
export function CalcSessionView() {
  const { t } = useTranslation("daily");
  const { sessionId = "" } = useParams();
  const [session, setSession] = useState<CalcSession | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { fetchCalcSession(sessionId).then(s => { setSession(s); setIndex(s.current ?? s.positions.length - 1); }).catch(e => setError((e as Error).message)); }, [sessionId]);
  if (error) return <div className="page"><p>{t("calc.errors.request_failed")}</p><Link to="/calc">{t("calc.back")}</Link></div>;
  if (!session || index === null) return <div className="page"><p className="muted">{t("calc.loading")}</p></div>;
  const pos = session.positions[index];
  const update = (s: CalcSession) => setSession(s);
  const allDone = session.positions.every(p => p.result);
  return <div className="page calc-page" data-testid="calc-session">
    <p className="muted small"><Link to="/calc">{t("calc.title")}</Link> · {t("calc.positionOf", { n: index + 1, total: session.positions.length })}</p>
    <nav className="btn-row calc-tabs" aria-label={t("calc.positions")}>
      {session.positions.map(p => <button key={p.index} type="button" className={`btn${p.index === index ? " primary" : ""}`} onClick={() => setIndex(p.index)}
        disabled={!p.result && p.index !== (session.current ?? -1)} data-testid={`calc-tab-${p.index}`}>
        {p.index + 1}{p.result ? ` · ${p.result.grade.score.ok}/${p.result.grade.score.of}` : ""}
      </button>)}
    </nav>
    {pos.result ? <CalcResult key={`r${pos.index}`} session={session} pos={pos} onSession={update} onNext={() => setIndex(session.current ?? index)} allDone={allDone} />
      : <TreeEditor key={`e${pos.index}`} session={session} pos={pos} onGraded={(s) => { setSession(s); setIndex(pos.index); }} />}
  </div>;
}

function useElapsed(since: string | null) {
  const [nowMs, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  if (!since) return 0;
  return Math.max(0, nowMs - Date.parse(since));
}
const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

type Row = { text: string; eval: CalcEval | ""; parsed: ParsedLine | null };

function TreeEditor({ session, pos, onGraded }: { session: CalcSession; pos: CalcPosition; onGraded: (s: CalcSession) => void }) {
  const { t } = useTranslation("daily");
  const navigate = useNavigate();
  const storageKey = `calc-draft-${session.id}-${pos.index}`;
  const [rows, setRows] = useState<Row[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null"); if (Array.isArray(saved?.rows)) return saved.rows; } catch { /* no draft */ }
    return [{ text: "", eval: "", parsed: null }];
  });
  const [note, setNote] = useState<string>(() => { try { return JSON.parse(localStorage.getItem(storageKey) ?? "null")?.note ?? ""; } catch { return ""; } });
  const [chosen, setChosen] = useState<string | null>(null);
  const [openedAt, setOpenedAt] = useState<string | null>(pos.openedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const elapsed = useElapsed(openedAt);
  const target = session.rules.minutesPerPosition * 60_000;

  useEffect(() => {
    if (pos.openedAt) return;
    openCalcPosition(session.id, pos.index).then(s => setOpenedAt(s.positions[pos.index].openedAt)).catch(() => setOpenedAt(new Date().toISOString()));
  }, [session.id, pos.index, pos.openedAt]);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify({ rows, note })); } catch { /* storage full */ } }, [rows, note, storageKey]);

  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  function setRow(i: number, patch: Partial<Row>) {
    setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    if (patch.text !== undefined) {
      clearTimeout(timers.current[i]);
      const text = patch.text;
      timers.current[i] = setTimeout(() => {
        if (!text.trim()) { setRows(rs => rs.map((r, j) => (j === i ? { ...r, parsed: null } : r))); return; }
        parseCalcLine(session.id, pos.index, text).then(parsed => setRows(rs => rs.map((r, j) => (j === i && r.text === text ? { ...r, parsed } : r)))).catch(() => undefined);
      }, 400);
    }
  }
  const valid = rows.filter(r => r.text.trim() && r.parsed && !r.parsed.error);
  const invalid = rows.some(r => r.text.trim() && r.parsed?.error);
  const pending = rows.some(r => r.text.trim() && !r.parsed);
  const candidates = useMemo(() => {
    const out: Array<{ uci: string; san: string }> = [];
    for (const r of valid) { const u = r.parsed!.uci[0]; if (u && !out.some(c => c.uci === u)) out.push({ uci: u, san: r.parsed!.san[0] }); }
    return out;
  }, [valid]);
  const chosenUci = candidates.some(c => c.uci === chosen) ? chosen : candidates[0]?.uci ?? null;

  async function submit() {
    setBusy(true); setError(null);
    try {
      const s = await submitCalcTree(session.id, pos.index, { lines: rows.filter(r => r.text.trim()).map(r => ({ text: r.text, eval: r.eval || null })), chosenUci, note });
      try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
      onGraded(s);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function stop() {
    await finishCalc(session.id).catch(() => undefined);
    navigate("/calc");
  }

  return <div className="daily-grid">
    <div className="daily-board">
      <PlayBoard fen={pos.fen} orientation={pos.orientation} readOnly disabled onMove={() => false} highlight={pos.lastMove ?? undefined} />
      <p className="muted small">{pos.source === "own" ? t("calc.fromGame", { n: pos.moveNumber ?? "?" }) : t("calc.fromPuzzle", { rating: pos.rating ?? "?" })}</p>
    </div>
    <div className="daily-panel">
      <p className="daily-prompt">{t(`calc.toMove.${pos.color}`)}</p>
      <p className={`calc-clock${elapsed >= target ? " calc-clock-over" : ""}`} aria-live="off" data-testid="calc-clock">
        {clock(elapsed)} / {session.rules.minutesPerPosition}:00
      </p>
      {elapsed >= target && <p className="small" role="status">{t("calc.overTime")}</p>}
      <details className="small" open={pos.index === 0}>
        <summary>{t("calc.rulesTitle")}</summary>
        <ol>{(t("calc.rules", { returnObjects: true }) as string[]).map((s, i) => <li key={i}>{s}</li>)}</ol>
        <p className="muted">{t("calc.notation")}</p>
      </details>
      <h2 className="small">{t("calc.yourTree")}</h2>
      <ul className="calc-lines">{rows.map((r, i) => <li key={i} className="calc-line" data-testid={`calc-line-${i}`}>
        <label className="sr-only" htmlFor={`calc-line-${i}`}>{t("calc.lineLabel", { n: i + 1 })}</label>
        <input id={`calc-line-${i}`} type="text" className="mono" value={r.text} placeholder={i === 0 ? t("calc.placeholder") : ""} autoCapitalize="off" autoCorrect="off" spellCheck={false}
          onChange={e => setRow(i, { text: e.target.value, parsed: null })} data-testid={`calc-line-input-${i}`} />
        <select value={r.eval} onChange={e => setRow(i, { eval: e.target.value as CalcEval | "" })} aria-label={t("calc.evalLabel")} data-testid={`calc-line-eval-${i}`}>
          <option value="">{t("calc.evalPrompt")}</option>
          {EVALS.map(v => <option key={v} value={v}>{t(`calc.eval.${v}`)}</option>)}
        </select>
        {rows.length > 1 && <button type="button" className="btn ghost small" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} aria-label={t("calc.removeLine")}>✕</button>}
        {r.parsed?.error && r.text.trim() ? <p className="small calc-line-error" role="alert">{t(`calc.parse.${r.parsed.error.reason}`, { token: r.parsed.error.token, ok: r.parsed.san.join(" ") || "—" })}</p>
          : r.parsed?.san.length ? <p className="small muted mono">{r.parsed.san.join(" ")}</p> : null}
      </li>)}</ul>
      {rows.length < session.rules.maxLines && <button type="button" className="btn" onClick={() => setRows(rs => [...rs, { text: "", eval: "", parsed: null }])} data-testid="calc-add-line">{t("calc.addLine")}</button>}
      {candidates.length > 0 && <fieldset className="calc-choice">
        <legend>{t("calc.choose")}</legend>
        {candidates.map(c => <label key={c.uci} className="calc-choice-option"><input type="radio" name="calc-chosen" checked={chosenUci === c.uci} onChange={() => setChosen(c.uci)} /> <span className="mono">{c.san}</span></label>)}
      </fieldset>}
      <label className="calc-note">{t("calc.noteLabel")}
        <textarea value={note} maxLength={1000} rows={2} onChange={e => setNote(e.target.value)} data-testid="calc-note" />
      </label>
      {valid.length > 0 && valid.every(r => !r.eval) && <p className="small muted">{t("calc.evalHint")}</p>}
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={busy || !valid.length || invalid || pending} onClick={() => void submit()} data-testid="calc-submit">
          {busy ? t("calc.grading") : t("calc.submit")}
        </button>
        <button type="button" className="btn ghost" onClick={() => void stop()}>{t("calc.stop")}</button>
      </div>
      {error && <p className="small" role="alert">{t(`calc.errors.${error}`, { defaultValue: t("calc.errors.request_failed") })}</p>}
    </div>
  </div>;
}

/** Steps through a line on the board, from the exercise position. */
function useLineBoard(fen: string) {
  const [line, setLine] = useState<string[] | null>(null);
  const [ply, setPly] = useState(0);
  const boardFen = useMemo(() => {
    if (!line) return fen;
    const chess = new Chess(fen);
    for (const san of line.slice(0, ply)) { try { chess.move(san); } catch { break; } }
    return chess.fen();
  }, [fen, line, ply]);
  return { line, ply, boardFen, show: (l: string[]) => { setLine(l); setPly(l.length); }, step: (d: number) => setPly(p => Math.max(0, Math.min(line?.length ?? 0, p + d))), reset: () => { setLine(null); setPly(0); } };
}

function Mark({ ok }: { ok: boolean | null }) {
  return <span className={`calc-mark calc-mark-${ok === null ? "na" : ok ? "ok" : "no"}`} aria-hidden="true">{ok === null ? "–" : ok ? "✓" : "✗"}</span>;
}

function CalcResult({ session, pos, onSession, onNext, allDone }: { session: CalcSession; pos: CalcPosition; onSession: (s: CalcSession) => void; onNext: () => void; allDone: boolean }) {
  const { t, i18n } = useTranslation("daily");
  const r = pos.result!; const c = r.grade.checks; const lines = pos.lines ?? [];
  const board = useLineBoard(pos.fen);
  const [coach, setCoach] = useState(pos.coach ?? null);
  const [asking, setAsking] = useState(false);
  const evalName = (v: CalcEval | null) => (v ? t(`calc.eval.${v}`) : "—");
  const ask = () => {
    setAsking(true);
    coachCalc(session.id, pos.index, i18n.language).then(x => setCoach(x.coach)).catch(() => setCoach({ status: "unavailable", text: null, locale: i18n.language })).finally(() => setAsking(false));
  };
  const main = c.evaluation.main;
  const mainEval = main !== null ? r.grade.evals[main] : null;
  const chosen = pos.chosenSan ?? "";
  // Replies as good as the engine's first one count too (absent in trees corrected before serious-calc-v2).
  const defence = c.defence; const seen = defence.seenSan ?? []; const equal = defence.equalSan ?? [];
  const defenceText = defence.ok === null ? t("calc.check.defence.none", { move: chosen })
    : !defence.ok ? `${t("calc.check.defence.no", { move: chosen, reply: defence.replySan })}${equal.length ? ` ${t("calc.check.defence.equal", { list: equal.join(", ") })}` : ""}`
    : seen.length && !seen.includes(defence.replySan ?? "") ? t("calc.check.defence.alternative", { move: chosen, reply: defence.replySan, seen: seen.join(", ") })
    : t("calc.check.defence.ok", { move: chosen, reply: defence.replySan, count: defence.depth });
  return <div className="daily-grid">
    <div className="daily-board">
      <PlayBoard fen={board.boardFen} orientation={pos.orientation} readOnly disabled onMove={() => false} />
      {board.line ? <div className="btn-row">
        <button type="button" className="btn" onClick={() => board.step(-1)} aria-label={t("calc.prev")}>◀</button>
        <span className="mono small">{board.line.slice(0, board.ply).join(" ") || t("calc.startPos")}</span>
        <button type="button" className="btn" onClick={() => board.step(1)} aria-label={t("calc.next")}>▶</button>
        <button type="button" className="btn ghost" onClick={board.reset}>{t("calc.resetBoard")}</button>
      </div> : <p className="muted small">{t("calc.clickLine")}</p>}
    </div>
    <div className="daily-panel">
      <h2 data-testid="calc-score">{t("calc.score", { ok: r.grade.score.ok, of: r.grade.score.of })}</h2>
      <ul className="calc-checks">
        <li data-testid="calc-check-candidates"><Mark ok={c.candidates.ok} /> <strong>{t("calc.check.candidates.title")}.</strong>{" "}
          {c.candidates.ok ? t("calc.check.candidates.ok", { list: c.candidates.found.join(", ") }) : t("calc.check.candidates.no", { list: r.grade.workingMoves.join(", ") })}</li>
        <li data-testid="calc-check-defence"><Mark ok={c.defence.ok} /> <strong>{t("calc.check.defence.title")}.</strong>{" "}
          {defenceText}</li>
        <li data-testid="calc-check-evaluation"><Mark ok={c.evaluation.ok} /> <strong>{t("calc.check.evaluation.title")}.</strong>{" "}
          {c.evaluation.ok === null ? t("calc.check.evaluation.none")
            : c.evaluation.ok ? t(c.evaluation.exact ? "calc.check.evaluation.exact" : "calc.check.evaluation.close", { given: evalName(mainEval?.given ?? null), engine: evalName(mainEval?.engine ?? null) })
            : t("calc.check.evaluation.no", { given: evalName(mainEval?.given ?? null), engine: evalName(mainEval?.engine ?? null) })}
          {c.evaluation.optimistic.length > 0 && <> {t("calc.check.evaluation.optimistic", { count: c.evaluation.optimistic.length })}</>}</li>
        <li data-testid="calc-check-decision"><Mark ok={c.decision.ok} /> <strong>{t("calc.check.decision.title")}.</strong>{" "}
          {t(`calc.check.decision.${c.decision.verdict}`, { move: chosen })}
          {pos.playedSan && <> {t("calc.inGame", { move: pos.playedSan })}</>}</li>
      </ul>

      <h3 className="small">{t("calc.yourTree")}</h3>
      <ul className="calc-tree">{lines.map((l, i) => {
        const cand = r.grade.candidates.find(x => x.uci === l.uci[0]);
        return <li key={i}><button type="button" className="btn ghost calc-tree-line" onClick={() => board.show(l.san)}>
          <span className="mono">{l.san.join(" ")}</span>
        </button>{" "}
          {cand && <span className={`badge calc-verdict-${cand.verdict}`}>{t(`calc.verdict.${cand.verdict}`)}</span>}{" "}
          <span className="small muted">{t("calc.endEval", { given: evalName(l.eval), engine: evalName(r.lineEnds[i] ?? null) })}</span>
        </li>;
      })}</ul>

      <h3 className="small">{t("calc.engineTree")}</h3>
      <ul className="calc-tree">{r.engineTree.map((l, i) => <li key={i}>
        <button type="button" className="btn ghost calc-tree-line" onClick={() => board.show(l.san)}><span className="mono">{l.san.join(" ")}</span></button>{" "}
        <span className={`badge calc-verdict-${l.verdict}`}>{t(`calc.verdict.${l.verdict}`)}</span> <span className="small muted">{evalName(l.eval)}</span>
      </li>)}</ul>
      {r.chosenLine.length > 1 && <p className="small">{t("calc.afterChosen", { move: chosen })}{" "}
        <button type="button" className="btn ghost calc-tree-line" onClick={() => board.show(r.chosenLine)}><span className="mono">{r.chosenLine.join(" ")}</span></button></p>}

      {coach?.text ? <div className="card drill-explain"><h3 className="small muted">{t("calc.coachTitle")}</h3><p data-testid="calc-coach">{coach.text}</p></div>
        : <div>
          <button type="button" className="btn" disabled={asking} onClick={ask} data-testid="calc-coach-ask">{asking ? t("calc.coachLoading") : t("calc.coachAsk")}</button>
          {coach && coach.status !== "ok" && <p className="muted small">{t(`explain.status.${coach.status}`, { defaultValue: t("explain.status.unavailable") })}</p>}
        </div>}

      <div className="btn-row">
        {allDone ? <>
          <p>{t("calc.done")}</p>
          <Link className="btn primary" to="/calc" onClick={() => { void finishCalc(session.id).then(onSession).catch(() => undefined); }}>{t("calc.back")}</Link>
        </> : <button type="button" className="btn primary" onClick={onNext} data-testid="calc-next">{t("calc.nextPosition")}</button>}
      </div>
    </div>
  </div>;
}
