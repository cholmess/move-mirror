import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PlayBoard } from "./PlayBoard";
import {
  abandonExam, fetchExam, fetchExamSession, giveUpExamItem, moveExam, openExamItem, startExam,
  type ExamItem, type ExamOverview, type ExamSession,
} from "../api/examClient";

const pawns = (cp: number | undefined | null) => (typeof cp === "number" ? (Math.abs(cp) >= 90_000 ? (cp > 0 ? "#" : "-#") : `${cp > 0 ? "+" : ""}${(cp / 100).toFixed(1)}`) : "—");

/** "Examen de nivel": the level ladder, what each exam asks for, and the start button. */
export function ExamHome() {
  const { t, i18n } = useTranslation("exam");
  const navigate = useNavigate();
  const [data, setData] = useState<ExamOverview | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { fetchExam().then(setData).catch(() => setError("request_failed")); }, []);
  async function start(level: number) {
    setBusy(level); setError(null);
    try { const s = await startExam(level); navigate(`/exam/${s.id}`); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language);
  return <div className="page exam-page" data-testid="exam-home">
    <h1>{t("title")}</h1>
    <p className="lede">{t("lede")}</p>
    {data && <section className="card exam-status" data-testid="exam-status">
      <p><strong>{data.graduated ? t("graduated", { level: data.graduated }) : t("notGraduated")}</strong></p>
      <p className="muted small">{data.level ? t("yourLevel", { level: data.level }) : t("noLevel")}</p>
    </section>}
    <section className="card">
      <h2>{t("how.title")}</h2>
      <ol className="calc-how">{(t("how.steps", { returnObjects: true, count: data?.rules.tactics ?? 8 }) as string[]).map((s, i) => <li key={i}>{s}</li>)}</ol>
      <p className="muted small">{t("how.why")}</p>
    </section>
    {data && !data.engine && <p className="muted" role="alert">{t("errors.engine_unavailable")}</p>}
    {data && data.engine && !data.bank && <p className="muted" role="alert">{t("errors.no_puzzles")}</p>}
    {error && <p className="error" role="alert">{t(`errors.${error}`, { defaultValue: t("errors.request_failed") })}</p>}
    {data?.active && <section className="card" data-testid="exam-active">
      <p>{t("activeExam", { level: data.active.level, done: data.active.done, total: data.active.total })}</p>
      <Link className="btn primary" to={`/exam/${data.active.id}`}>{t("continue")}</Link>
    </section>}
    {data && <ul className="exam-ladder" data-testid="exam-ladder">
      {data.levels.map((l) => {
        const recommended = l.level === data.recommended;
        return <li key={l.level} className={`exam-rung exam-${l.status}${recommended ? " exam-recommended" : ""}`} data-testid={`exam-level-${l.level}`}>
          <div className="exam-rung-head">
            <strong className="exam-rung-level">{l.level}</strong>
            {l.status === "passed" && <span className="badge badge-high">{t("passedOn", { date: date(l.passedAt!) })}</span>}
            {recommended && l.status !== "passed" && <span className="badge badge-medium">{t("recommended")}</span>}
          </div>
          <p className="small muted">{t("asks", { tactics: l.tactics, moves: l.ownMoves, defense: l.defenseMoves })}</p>
          {l.status !== "passed" && (l.cooldownUntil
            ? <p className="small muted">{t("cooldown", { date: date(l.cooldownUntil) })}</p>
            : <button type="button" className={`btn${recommended ? " primary" : ""}`} disabled={busy !== null || !data.engine || !data.bank || Boolean(data.active)}
              onClick={() => void start(l.level)} data-testid={`exam-start-${l.level}`}>
              {busy === l.level ? t("preparing") : t("start", { level: l.level })}
            </button>)}
          {l.attempts > 0 && l.status !== "passed" && <p className="small muted">{t("attempts", { count: l.attempts })}</p>}
        </li>;
      })}
    </ul>}
    {data && data.history.length > 0 && <section className="card">
      <h2>{t("history.title")}</h2>
      <table className="calc-history"><thead><tr><th>{t("history.date")}</th><th>{t("history.level")}</th><th>{t("part.tactic")}</th><th>{t("part.endgame")}</th><th>{t("part.defense")}</th><th>{t("history.outcome")}</th></tr></thead>
        <tbody>{data.history.map((h) => <tr key={h.id}>
          <td><Link to={`/exam/${h.id}`}>{date(h.finishedAt ?? h.startedAt)}</Link></td><td>{h.level}</td>
          <td>{h.tactics.solved}/{h.tactics.total}</td><td>{mark(h.endgame)}</td><td>{mark(h.defense)}</td>
          <td>{t(`outcome.${h.outcome ?? "failed"}`)}</td>
        </tr>)}</tbody></table>
    </section>}
  </div>;
}
/** Progreso: the level passed and the way to the next exam. */
export function ExamProgressCard() {
  const { t } = useTranslation("exam");
  const [data, setData] = useState<ExamOverview | null>(null);
  useEffect(() => { fetchExam().then(setData).catch(() => setData(null)); }, []);
  if (!data) return null;
  return <section className="card" data-testid="exam-card">
    <h2>{t("title")}</h2>
    <p><strong>{data.graduated ? t("graduated", { level: data.graduated }) : t("notGraduated")}</strong></p>
    <p className="muted small">{data.recommended ? t("card.next", { level: data.recommended }) : t("card.all")}</p>
    <Link className="btn" to="/exam">{t("card.cta")}</Link>
  </section>;
}

const mark = (r: string | null) => (r === "passed" ? "✓" : r === "failed" ? "✗" : "—");

function useClock(item: ExamItem | null) {
  const [now, setNow] = useState(Date.now());
  const running = Boolean(item && !item.result && item.servedAt && item.limitMs);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running, item?.index]);
  if (!item?.servedAt || !item.limitMs) return null;
  const elapsed = now - Date.parse(item.servedAt);
  const remaining = Math.max(0, Math.ceil((item.limitMs - elapsed) / 1000));
  return { remaining, label: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`, ratio: Math.min(1, elapsed / item.limitMs) };
}

/** One exam: item by item, then the verdict with every solution. */
export function ExamSessionView() {
  const { t } = useTranslation("exam");
  const { sessionId = "" } = useParams();
  const navigate = useNavigate();
  const [exam, setExam] = useState<ExamSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The item just finished, shown with its solution until the player moves on.
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => { fetchExamSession(sessionId).then(setExam).catch((e) => setError((e as Error).message)); }, [sessionId]);
  const item = exam && exam.current !== null ? exam.items[exam.current] : null;
  const clock = useClock(item);
  // When the clock runs out, ask the server: it marks the puzzle as missed.
  useEffect(() => {
    if (clock && clock.remaining === 0 && item && !item.result) {
      const at = item.index;
      const id = setTimeout(() => { void fetchExamSession(sessionId).then((s) => { setExam(s); if (s.items[at].result) setShown(at); }); }, 2500);
      return () => clearTimeout(id);
    }
  }, [clock?.remaining === 0, item?.index]);

  async function run(fn: () => Promise<ExamSession>, after?: (s: ExamSession) => void) {
    setBusy(true); setError(null);
    try { const s = await fn(); setExam(s); after?.(s); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function play(uci: string) {
    if (!item) return;
    const at = item.index;
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await moveExam(sessionId, uci);
      setExam(r.exam);
      if (r.status === "continue") setNotice(r.replySan ? t("reply", { move: r.replySan }) : null);
      else if (r.status === "unverified") setError("move_unverified");
      else { setShown(at); setNotice(null); }
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  if (error && !exam) return <div className="page"><p className="error">{t(`errors.${error}`, { defaultValue: t("errors.request_failed") })}</p><Link to="/exam">{t("back")}</Link></div>;
  if (!exam) return <div className="page"><p className="muted">{t("loading")}</p></div>;

  const strip = <ol className="exam-strip" aria-label={t("progress")}>{exam.items.map((i) => <li key={i.index}
    className={`exam-dot exam-dot-${i.result ?? (i.index === exam.current ? "now" : "todo")}`} title={t(`part.${i.kind}`)}>{i.kind === "tactic" ? i.index + 1 : i.kind === "endgame" ? "F" : "D"}</li>)}</ol>;
  const head = <div className="exam-head">
    <p className="muted small"><Link to="/exam">{t("title")}</Link> · {t("examFor", { level: exam.level })}</p>
    {strip}
  </div>;

  // Feedback for the item just finished (also when it ended the exam).
  if (shown !== null && exam.items[shown]?.result) {
    const done = exam.items[shown];
    return <div className="page exam-session" data-testid="exam-session">
      {head}
      <div className="daily-grid">
        <div className="daily-board"><PlayBoard fen={done.kind === "defense" ? done.fen : done.startFen ?? done.fen} orientation={done.orientation} disabled readOnly onMove={() => false} /></div>
        <div className="daily-panel"><ItemFeedback item={done} />
          <div className="btn-row">
            {exam.finishedAt
              ? <button type="button" className="btn primary" onClick={() => setShown(null)} data-testid="exam-see-result">{t("seeResult")}</button>
              : <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => openExamItem(sessionId), () => setShown(null))} data-testid="exam-next">{t("next")}</button>}
          </div>
        </div>
      </div>
    </div>;
  }

  if (exam.finishedAt || !item) return <ExamResultView exam={exam} />;

  if (!item.servedAt) {
    const first = item.index === 0;
    return <div className="page exam-session" data-testid="exam-session">
      {head}
      <section className="card" data-testid="exam-intro">
        {first && <><h1>{t("examFor", { level: exam.level })}</h1><p className="lede">{t("intro.lede", { tactics: exam.spec.tactics, moves: exam.spec.ownMoves, defense: exam.spec.defense.moves, fails: exam.spec.tacticFailsAllowed })}</p>
          {exam.relaxed && <p className="muted small">{t("relaxed")}</p>}</>}
        <h2>{t(`intro.${item.kind}.title`, { n: item.index + 1, total: exam.spec.tactics })}</h2>
        <p>{t(`intro.${item.kind}.body`, { moves: item.ownMoves, time: `${Math.floor((item.limitMs ?? 0) / 60000)}:${String(Math.round(((item.limitMs ?? 0) % 60000) / 1000)).padStart(2, "0")}`, target: item.target })}</p>
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => openExamItem(sessionId))} data-testid="exam-open">{first ? t("begin") : t("go")}</button>
          {first && <button type="button" className="btn ghost" disabled={busy} onClick={() => { void abandonExam(sessionId).then(() => navigate("/exam")); }}>{t("notNow")}</button>}
        </div>
        {first && <p className="muted small">{t("intro.leaveNote")}</p>}
      </section>
    </div>;
  }

  const defense = item.kind === "defense";
  return <div className="page exam-session" data-testid="exam-session">
    {head}
    <div className="daily-topbar">
      <span className="badge">{t(`part.${item.kind}`)}</span>
      {!defense && <span className="badge badge-medium">{t("yourMoves", { count: item.ownMoves })}</span>}
      {defense && <span className="badge badge-medium" data-testid="exam-defense-count">{t("defenseCount", { done: item.movesDone, target: item.target })}</span>}
      {clock && <span className={`mono daily-clock${clock.remaining <= 20 ? " late" : ""}`}>{clock.label}</span>}
    </div>
    {clock && <div className="daily-timebar" aria-hidden="true"><span style={{ width: `${clock.ratio * 100}%` }} /></div>}
    <div className="daily-grid">
      <div className="daily-board">
        <PlayBoard fen={item.fen} orientation={item.orientation} disabled={busy} highlight={item.lastMove ?? undefined}
          onMove={(from, to, promotion) => { void play(`${from}${to}${promotion ?? ""}`); return true; }} />
      </div>
      <div className="daily-panel">
        <p className="daily-prompt" data-testid="exam-prompt">{defense ? t("prompt.defense", { color: t(`color.${item.solverColor}`) }) : t("prompt.puzzle", { color: t(`color.${item.solverColor}`) })}</p>
        {defense && <p className="muted small">{t("prompt.defenseHint")}</p>}
        {defense && item.movesSan && item.movesSan.length > 0 && <p className="mono small" data-testid="exam-defense-moves">{item.movesSan.join(" ")}</p>}
        {busy && <p className="muted small" aria-live="polite">{defense ? t("thinking") : t("checking")}</p>}
        {notice && <p className="status status-completed" aria-live="polite">{notice}</p>}
        {error && <p className="error">{t(`errors.${error}`, { defaultValue: t("errors.request_failed") })}</p>}
        <p className="muted small">{t("tally", { fails: exam.tacticFails, allowed: exam.spec.tacticFailsAllowed })}</p>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => giveUpExamItem(sessionId), () => setShown(item.index))}>{defense ? t("giveUpDefense") : t("giveUp")}</button>
      </div>
    </div>
  </div>;
}

function ItemFeedback({ item }: { item: ExamItem }) {
  const { t } = useTranslation("exam");
  const ok = item.result === "passed";
  return <div className="daily-feedback" data-testid="exam-feedback" aria-live="polite">
    <p className={ok ? "status status-completed" : "status status-failed"}>{t(`reason.${item.reason ?? (ok ? "solved" : "wrong")}`)}</p>
    {item.kind !== "defense" && <>
      {item.playedSan && (item.reason === "wrong" || item.reason === "alternative") && <p>{t("yourMove", { move: item.playedSan })}</p>}
      <p className="mono" data-testid="exam-solution">{t("solution", { line: (item.solutionSan ?? []).join(" ") })}</p>
      {item.puzzleId && <p className="muted small">{t("credit", { id: item.puzzleId, rating: item.rating })}</p>}
    </>}
    {item.kind === "defense" && <>
      <p>{t("defense.evals", { start: pawns(item.startEval), floor: pawns(item.floor), end: pawns(item.evals?.at(-1)) })}</p>
      {item.movesSan && item.movesSan.length > 0 && <p className="mono small">{item.movesSan.join(" ")}</p>}
      {!ok && item.heldBySan && <p>{t("defense.heldBy", { move: item.heldBySan })}</p>}
      {!ok && item.refutationSan && item.refutationSan.length > 0 && <p className="mono small">{t("defense.refutation", { line: item.refutationSan.join(" ") })}</p>}
    </>}
  </div>;
}

function ExamResultView({ exam }: { exam: ExamSession }) {
  const { t } = useTranslation("exam");
  const passed = exam.outcome === "passed";
  const tactics = exam.items.filter((i) => i.kind === "tactic");
  return <div className="page exam-session" data-testid="exam-result">
    <p className="muted small"><Link to="/exam">{t("title")}</Link> · {t("examFor", { level: exam.level })}</p>
    <section className={`card exam-verdict ${passed ? "exam-verdict-pass" : "exam-verdict-fail"}`}>
      <h1>{passed ? t("result.passed", { level: exam.level }) : t("result.failed", { level: exam.level })}</h1>
      <p className="lede">{passed ? t("result.passedBody") : t("result.failedBody", { days: 3 })}</p>
      <ul className="exam-parts">
        <li>{t("part.tactic")}: {t("result.tactics", { solved: tactics.filter((i) => i.result === "passed").length, total: tactics.length })}</li>
        {exam.items.filter((i) => i.kind !== "tactic").map((i) => <li key={i.index}>{t(`part.${i.kind}`)}: {i.result ? t(`reason.${i.reason}`) : t("result.notReached")}</li>)}
      </ul>
    </section>
    <section className="card">
      <h2>{t("result.review")}</h2>
      <ol className="exam-review">{exam.items.filter((i) => i.result).map((i) => <li key={i.index}>
        <strong>{mark(i.result)} {t(`part.${i.kind}`)}{i.kind === "tactic" ? ` ${i.index + 1}` : ""}</strong>
        {i.kind !== "defense" ? <span className="mono small"> {(i.solutionSan ?? []).join(" ")}</span> : <span className="small"> {t("defense.evals", { start: pawns(i.startEval), floor: pawns(i.floor), end: pawns(i.evals?.at(-1)) })}</span>}
        {i.result === "failed" && <span className="muted small"> · {t(`reason.${i.reason}`)}</span>}
      </li>)}</ol>
    </section>
    <Link className="btn primary" to="/exam">{t("back")}</Link>
  </div>;
}
