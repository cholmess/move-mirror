import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Chess } from "chess.js";
import { LEARN_STEPS } from "@shared/lessons/opposition-content.js";
import { localizeSan } from "../domain/scoresheet";
import {
  answerLesson, fetchLesson, giveUpLesson, hintLesson, moveLesson, nextLessonItem, saveLessonStep, startLesson, startLessonTest,
  type LessonItem, type LessonMistake, type LessonResult, type LessonState,
} from "../api/lessonClient";
import { PlayBoard } from "./PlayBoard";

type LearnStep = {
  id: string; kind: "squares" | "question" | "line" | "contrast" | "summary"; fen?: string; squares?: string[]; options?: string[]; answer?: string;
  result?: LessonResult; moves?: string[]; asks?: Record<number, { also: string[] }>; notes?: number[];
};
const STEPS = LEARN_STEPS as unknown as LearnStep[];
const KEY = "rgba(110,231,183,.5)";
const WRONG = "rgba(248,113,113,.5)";
const paint = (squares: string[] | undefined, color = KEY) => Object.fromEntries((squares ?? []).map((s) => [s, color]));
const PARTS = ["baseline", "learn", "practice", "test"] as const;
const partOf = (l: LessonState) => (l.phase === "start" ? 0 : l.phase === "waiting" || l.phase === "test" ? 3 : l.phase === "passed" ? 4 : PARTS.indexOf(l.phase as "learn"));

/** Moves as the player writes them in their language. */
function useSan() { const { i18n } = useTranslation(); return (san: string) => localizeSan(san, i18n.language); }

/** One complete lesson: starting point, teaching, practice with less and less help, and a test days later. */
export function LessonView() {
  const { t } = useTranslation("lessons");
  const { lessonId = "" } = useParams();
  const [lesson, setLesson] = useState<LessonState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchLesson(lessonId).then(setLesson).catch((e) => setError((e as Error).message)); }, [lessonId]);
  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError((e as Error).message); return null; } finally { setBusy(false); }
  }
  const load = async (fn: () => Promise<LessonState>) => { const l = await run(fn); if (l) setLesson(l); };
  const message = error && <p className="error" role="alert">{t(`errors.${error}`, { defaultValue: t("errors.request_failed") })}</p>;
  if (!lesson) return <div className="page">{message ?? <p className="muted">{t("loading")}</p>}</div>;

  const now = partOf(lesson);
  return <div className="page lesson-page" data-testid="lesson" data-phase={lesson.phase}>
    <header className="lesson-head">
      <h1>{t("opposition.title")}</h1>
      <ol className="lesson-parts" aria-label={t("parts.label")}>{PARTS.map((p, i) => <li key={p} className={i < now ? "is-done" : i === now ? "is-now" : ""} aria-current={i === now ? "step" : undefined}>{t(`parts.${p}`)}</li>)}</ol>
    </header>
    {message}
    {lesson.phase === "start" && <section className="card" data-testid="lesson-start">
      <p className="lede">{t("opposition.lede")}</p>
      <ol className="lesson-plan">{(t("opposition.plan", { returnObjects: true, days: lesson.rules.testAfterDays }) as string[]).map((s) => <li key={s}>{s}</li>)}</ol>
      <p className="muted small">{t("opposition.time")}</p>
      <button type="button" className="btn primary" disabled={busy} onClick={() => void load(() => startLesson(lessonId))} data-testid="lesson-begin">{t("begin")}</button>
    </section>}
    {lesson.phase === "learn" && <Learn lesson={lesson} busy={busy} onStep={(n) => load(() => saveLessonStep(lessonId, n))} />}
    {lesson.phase === "practice" && lesson.test && !lesson.test.passed && lesson.item && !lesson.item.movesSan.length && <TestResult lesson={lesson} />}
    {lesson.item && <Exercise key={lesson.item.id} lesson={lesson} item={lesson.item} busy={busy} setLesson={setLesson} run={run} />}
    {(lesson.phase === "waiting" || lesson.phase === "passed") && <>
      {lesson.phase === "waiting" && <Waiting lesson={lesson} busy={busy} onStart={() => void load(() => startLessonTest(lessonId))} />}
      {lesson.test && lesson.phase === "passed" && <TestResult lesson={lesson} />}
      {!lesson.testReady && <section className="card"><Summary /></section>}
      <Link className="btn ghost" to="/daily">{t("backToday")}</Link>
    </>}
  </div>;
}

/* ---------- Teaching ---------- */

function Learn({ lesson, busy, onStep }: { lesson: LessonState; busy: boolean; onStep: (n: number) => Promise<void> }) {
  const { t } = useTranslation("lessons");
  const [index, setIndex] = useState(Math.min(lesson.learnStep, STEPS.length - 1));
  const [done, setDone] = useState(false);
  const step = STEPS[index];
  // A step already completed can be left without answering it again.
  const ready = done || index < lesson.learnStep || step.kind === "summary";
  function go(to: number) { setDone(false); setIndex(Math.min(to, STEPS.length - 1)); window.scrollTo?.(0, 0); }
  return <section data-testid="lesson-learn" data-step={step.id}>
    <p className="muted small">{t("learn.count", { n: index + 1, total: STEPS.length })}</p>
    <h2>{t(`steps.${step.id}.title`)}</h2>
    {step.kind === "squares" && <SquaresStep key={step.id} step={step} onDone={() => setDone(true)} />}
    {step.kind === "question" && <QuestionStep key={step.id} step={step} onDone={() => setDone(true)} />}
    {step.kind === "line" && <LineStep key={step.id} step={step} onDone={() => setDone(true)} />}
    {step.kind === "contrast" && <ContrastStep key={step.id} step={step} onDone={() => setDone(true)} />}
    {step.kind === "summary" && <div className="card"><Summary /></div>}
    <div className="btn-row lesson-nav">
      {index > 0 && <button type="button" className="btn ghost" onClick={() => go(index - 1)}>{t("learn.back")}</button>}
      <button type="button" className="btn primary" disabled={!ready || busy} data-testid="lesson-next-step"
        onClick={() => void onStep(index + 1).then(() => go(index + 1))}>{step.kind === "summary" ? t("learn.toPractice") : t("learn.next")}</button>
      {!ready && <span className="muted small">{t(`learn.todo.${step.kind}`)}</span>}
    </div>
  </section>;
}

function StepText({ id }: { id: string }) {
  const { t } = useTranslation("lessons");
  return <>{(t(`steps.${id}.body`, { returnObjects: true }) as string[]).map((p) => <p key={p}>{p}</p>)}</>;
}

/** The player finds the key squares on the board. */
function SquaresStep({ step, onDone }: { step: LearnStep; onDone: () => void }) {
  const { t } = useTranslation("lessons");
  const [found, setFound] = useState<string[]>([]);
  const [wrong, setWrong] = useState<string | null>(null);
  const all = found.length === step.squares!.length;
  function pick(square: string) {
    if (all) return;
    if (!step.squares!.includes(square)) { setWrong(square); return; }
    setWrong(null);
    if (found.includes(square)) return;
    const next = [...found, square]; setFound(next);
    if (next.length === step.squares!.length) onDone();
  }
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={step.fen!} orientation="white" disabled readOnly onMove={() => false} pickSquare={pick} marks={{ ...paint(found), ...(wrong ? paint([wrong], WRONG) : {}) }} /></div>
    <div className="daily-panel">
      <StepText id={step.id} />
      <p className="daily-prompt">{t(`steps.${step.id}.ask`)}</p>
      <p aria-live="polite" className={all ? "status status-completed" : wrong ? "status status-failed" : "muted"} data-testid="lesson-squares">
        {all ? t(`steps.${step.id}.found`) : wrong ? t(`steps.${step.id}.wrong`, { square: wrong }) : t("learn.squaresLeft", { n: found.length, total: step.squares!.length })}</p>
    </div>
  </div>;
}

function QuestionStep({ step, onDone }: { step: LearnStep; onDone: () => void }) {
  const { t } = useTranslation("lessons");
  const [picked, setPicked] = useState<string | null>(null);
  const right = picked === step.answer;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={step.fen!} orientation="white" disabled readOnly onMove={() => false} marks={paint(step.squares)} /></div>
    <div className="daily-panel">
      <StepText id={step.id} />
      <p className="daily-prompt">{t(`steps.${step.id}.ask`)}</p>
      <div className="btn-row">{step.options!.map((o) => <button type="button" key={o} className="btn" disabled={picked !== null} onClick={() => { setPicked(o); onDone(); }} data-testid={`lesson-option-${o}`}>{t(`steps.${step.id}.options.${o}`)}</button>)}</div>
      {picked && <div aria-live="polite"><p className={right ? "status status-completed" : "status status-failed"}>{t(right ? "learn.right" : "learn.notQuite")}</p><p>{t(`steps.${step.id}.explain`)}</p></div>}
    </div>
  </div>;
}

/** Positions and moves of a model line, one entry per ply. */
function useLine(step: LearnStep) {
  return useMemo(() => {
    const c = new Chess(step.fen!); const fens = [c.fen()]; const sans: string[] = [];
    for (const u of step.moves!) { sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); fens.push(c.fen()); }
    return { fens, sans, first: new Chess(step.fen!).turn() };
  }, [step]);
}
/** "1. Kd5 Ke7 2. Kc6", or "1… Kd8 2. Ke6" when Black starts. */
function MoveText({ sans, first, upTo }: { sans: string[]; first: "w" | "b"; upTo: number }) {
  const san = useSan();
  const text = sans.slice(0, upTo).map((s, i) => { const ply = i + (first === "b" ? 1 : 0); return `${ply % 2 === 0 ? `${ply / 2 + 1}. ` : i === 0 ? "1… " : ""}${san(s)}`; }).join(" ");
  return <p className="mono small lesson-moves" data-testid="lesson-moves">{text}</p>;
}

/** A model line: the player predicts the moments that matter and steps through the rest. */
function LineStep({ step, onDone }: { step: LearnStep; onDone: () => void }) {
  const { t } = useTranslation("lessons");
  const { fens, sans, first } = useLine(step);
  const [ply, setPly] = useState(0);
  const [reached, setReached] = useState(0);
  const [feedback, setFeedback] = useState<"wrong" | "also" | null>(null);
  const ask = ply === reached ? step.asks?.[ply] : undefined;
  const end = ply === step.moves!.length;
  function to(n: number) { setPly(n); if (n > reached) setReached(n); if (n === step.moves!.length) onDone(); }
  function play(from: string, dest: string) {
    const uci = from + dest;
    if (step.moves![ply] === uci) { setFeedback(null); to(ply + 1); return true; }
    if (ask!.also.includes(uci)) { setFeedback("also"); to(ply + 1); return true; }
    setFeedback("wrong"); return false;
  }
  const note = step.notes!.filter((n) => n <= ply).length - 1;
  const last = ply > 0 ? step.moves![ply - 1] : null;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={fens[ply]} orientation={step.result === "draw" ? "black" : "white"} disabled={!ask} readOnly={!ask} onMove={play}
      highlight={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : undefined} marks={step.id === "attack" && ply < 8 ? paint(["c6", "d6", "e6"]) : undefined} /></div>
    <div className="daily-panel">
      {ply === 0 && <StepText id={step.id} />}
      <MoveText sans={sans} first={first} upTo={ply} />
      <p className={ask ? "daily-prompt" : ""} aria-live="polite" data-testid="lesson-note">{t(`steps.${step.id}.notes.${note}`)}</p>
      {feedback === "wrong" && <p className="status status-failed" data-testid="lesson-line-wrong">{t(`steps.${step.id}.wrong.${ply}`)}</p>}
      {feedback === "also" && <p className="status status-completed">{t("learn.also")}</p>}
      <div className="btn-row">
        <button type="button" className="btn ghost" disabled={ply === 0} onClick={() => { setFeedback(null); to(ply - 1); }}>{t("learn.prevMove")}</button>
        {!ask && !end && <button type="button" className="btn" onClick={() => { setFeedback(null); to(ply + 1); }} data-testid="lesson-next-move">{t("learn.nextMove")}</button>}
        {feedback === "wrong" && <button type="button" className="btn" onClick={() => { setFeedback(null); to(ply + 1); }}>{t("learn.showMove")}</button>}
      </div>
    </div>
  </div>;
}

/** Almost the same position, with one difference: the player says what changes before seeing it. */
function ContrastStep({ step, onDone }: { step: LearnStep; onDone: () => void }) {
  const { t } = useTranslation("lessons");
  const { fens, sans, first } = useLine(step);
  const [picked, setPicked] = useState<LessonResult | null>(null);
  const [ply, setPly] = useState(0);
  const last = ply > 0 ? step.moves![ply - 1] : null;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={fens[ply]} orientation="white" disabled readOnly onMove={() => false} highlight={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : undefined} /></div>
    <div className="daily-panel">
      <StepText id={step.id} />
      <p className="daily-prompt">{t("answer.ask", { color: t("color.white") })}</p>
      <AnswerButtons strong="white" disabled={picked !== null} onPick={(v) => { setPicked(v); onDone(); }} />
      {picked && <div aria-live="polite" data-testid="lesson-contrast-explain">
        <p className={picked === step.result ? "status status-completed" : "status status-failed"}>{t(picked === step.result ? "learn.right" : "learn.notQuite")}</p>
        <p>{t(`steps.${step.id}.explain`)}</p>
        <MoveText sans={sans} first={first} upTo={ply} />
        <div className="btn-row">
          <button type="button" className="btn ghost" disabled={ply === 0} onClick={() => setPly(ply - 1)}>{t("learn.prevMove")}</button>
          <button type="button" className="btn" disabled={ply === step.moves!.length} onClick={() => setPly(ply + 1)} data-testid="lesson-next-move">{t("learn.nextMove")}</button>
        </div>
      </div>}
    </div>
  </div>;
}

function Summary() {
  const { t } = useTranslation("lessons");
  return <div data-testid="lesson-summary">
    <h3>{t("steps.summary.lead")}</h3>
    <ol className="lesson-plan">{(t("steps.summary.questions", { returnObjects: true }) as string[]).map((q) => <li key={q}>{q}</li>)}</ol>
    <p>{t("steps.summary.defend")}</p>
  </div>;
}

/* ---------- Exercises: starting point, practice and test ---------- */

function AnswerButtons({ strong, disabled, onPick }: { strong: "white" | "black"; disabled: boolean; onPick: (v: LessonResult) => void }) {
  const { t } = useTranslation("lessons");
  return <div className="btn-row">
    <button type="button" className="btn" disabled={disabled} onClick={() => onPick("win")} data-testid="lesson-answer-win">{t("answer.win", { color: t(`color.${strong}`) })}</button>
    <button type="button" className="btn" disabled={disabled} onClick={() => onPick("draw")} data-testid="lesson-answer-draw">{t("answer.draw")}</button>
  </div>;
}

function Exercise({ lesson, item, busy, setLesson, run }: {
  lesson: LessonState; item: LessonItem; busy: boolean; setLesson: (l: LessonState) => void; run: <T>(fn: () => Promise<T>) => Promise<T | null>;
}) {
  const { t } = useTranslation("lessons");
  const san = useSan();
  const [mistake, setMistake] = useState<LessonMistake | null>(null);
  const [answered, setAnswered] = useState<boolean | null>(null);
  const measuring = lesson.phase !== "practice";
  const progress = lesson.progress!;
  const names = { strong: t(`color.${item.strong}`), weak: t(`color.${item.strong === "white" ? "black" : "white"}`), learner: item.learner ? t(`color.${item.learner}`) : "" };
  const failed = item.finished && item.result === "failed";
  // A failed exercise shows the position where it went wrong, with the move that kept the result.
  const lost = failed ? item.mistake : null;
  const marks = item.finished ? (measuring ? undefined : paint(lost ? undefined : item.startKeySquares)) : paint(item.keySquares ?? item.hintSquares);
  const arrow = lost?.right ? { from: lost.right.uci.slice(0, 2), to: lost.right.uci.slice(2, 4) } : item.arrow ?? (item.finished ? undefined : item.lastMove ?? undefined);

  async function answer(value: LessonResult) {
    const r = await run(() => answerLesson(lesson.id, item.id, value));
    if (r) { setAnswered(r.right ?? null); setLesson(r.lesson); }
  }
  async function play(uci: string) {
    setMistake(null);
    const r = await run(() => moveLesson(lesson.id, item.id, uci));
    if (r) { if (r.mistake && !r.lesson.item?.finished) setMistake(r.mistake); setLesson(r.lesson); }
  }
  const act = async (fn: () => Promise<LessonState>) => { const l = await run(fn); if (l) setLesson(l); };

  return <section data-testid="lesson-item" data-help={item.help}>
    <div className="exam-head">
      <p className="muted small">{t(`part.${lesson.phase}`, { n: progress.index + 1, total: progress.total })}</p>
      <ol className="exam-strip" aria-hidden="true">{progress.marks.map((m, i) => <li key={i} className={`exam-dot exam-dot-${m === "solved" ? "passed" : m === "failed" ? "failed" : i === progress.index ? "now" : "todo"}`}>{i + 1}</li>)}</ol>
    </div>
    {lesson.phase !== "practice" && progress.index === 0 && item.needsAnswer && <p>{t(`intro.${lesson.phase}`)}</p>}
    {lesson.phase === "practice" && !item.finished && <p className="muted small" data-testid="lesson-help-level">{t(`help.${item.help}`)}</p>}
    <div className="daily-grid">
      <div className="daily-board">
        <PlayBoard fen={lost?.fen ?? item.fen} orientation={item.orientation} disabled={busy || item.needsAnswer || item.finished} readOnly={item.needsAnswer || item.finished} marks={marks} highlight={arrow}
          onMove={(from, to, promotion) => { void play(`${from}${to}${promotion ?? ""}`); return true; }} />
      </div>
      <div className="daily-panel">
        {item.needsAnswer && <>
          <p className="daily-prompt">{t("answer.turn", { color: t(`color.${item.turn}`) })} {t("answer.ask", { color: names.strong })}</p>
          <AnswerButtons strong={item.strong} disabled={busy} onPick={(v) => void answer(v)} />
        </>}
        {!item.needsAnswer && !item.finished && <>
          {answered === true && !item.movesSan.length && <p className="status status-completed">{t("learn.right")}</p>}
          {answered === false && (item.ownMoves ?? 0) === 0 && <p className="status status-failed" data-testid="lesson-wrong-answer">{t(item.target === "win" ? "answer.wrongWin" : "answer.wrongDraw", names)} {t(`why.${item.why}`, names)}</p>}
          <p className="daily-prompt" data-testid="lesson-prompt">{t(item.target === "win" ? "prompt.win" : "prompt.draw", { ...names, n: item.holdMoves })}</p>
          {item.target === "draw" && <p className="muted small">{t("prompt.held", { done: item.ownMoves, n: item.holdMoves })}</p>}
          {item.idea && <p className="lesson-hint" data-testid="lesson-idea">{t(`idea.${item.target}.${item.idea}`)}</p>}
          {item.help === "ask" && item.hint === 1 && <p className="lesson-hint">{t(`hint.look.${item.target}`)}</p>}
          {item.help === "ask" && item.hint === 2 && <p className="lesson-hint">{t("hint.squares")}</p>}
          {mistake && <MistakeText mistake={mistake} retry />}
        </>}
        {item.finished && measuring && <p data-testid="lesson-saved">{t("saved")}</p>}
        {item.finished && !measuring && <div aria-live="polite" data-testid="lesson-feedback" data-result={item.result ?? undefined}>
          <p className={failed ? "status status-failed" : "status status-completed"}>{failed ? t("failed") : t(`solved.${item.reason}`, names)}</p>
          {lost ? <MistakeText mistake={lost} /> : failed && <p>{t(`failedBy.${item.reason}`)} {t(item.target === "win" ? "answer.isWin" : "answer.isDraw", names)} {t(`why.${item.why}`, names)}</p>}
          {!failed && <p>{t(`why.${item.why}`, names)}</p>}
          {failed && <p className="muted small">{t("comesBack")}</p>}
          {!failed && item.help === "ask" && <p className="muted small">{item.hintsUsed ? t("hintsUsed", { count: item.hintsUsed }) : t("noHints")}</p>}
        </div>}
        {item.movesSan.length > 0 && <p className="mono small lesson-moves">{item.movesSan.map(san).join(" ")}</p>}
        <div className="btn-row">
          {item.finished && <button type="button" className="btn primary" disabled={busy} onClick={() => void act(() => nextLessonItem(lesson.id, item.id))} data-testid="lesson-next">{t("next")}</button>}
          {!item.finished && !item.needsAnswer && item.help === "ask" && item.hint < lesson.rules.maxHint && <button type="button" className="btn" disabled={busy} onClick={() => void act(() => hintLesson(lesson.id, item.id))} data-testid="lesson-hint">{t(item.hint ? "hint.more" : "hint.first")}</button>}
          {!item.finished && item.help === "none" && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act(() => giveUpLesson(lesson.id, item.id))} data-testid="lesson-give-up">{t("giveUp")}</button>}
        </div>
      </div>
    </div>
  </section>;
}

/** What the move allowed, with the reply that proves it. When the player can try again, the right move stays hidden. */
function MistakeText({ mistake, retry = false }: { mistake: LessonMistake; retry?: boolean }) {
  const { t } = useTranslation("lessons");
  const san = useSan();
  return <div className="lesson-mistake" data-testid="lesson-mistake" aria-live="polite">
    <p>{t(`mistake.${mistake.reason}`, { move: san(mistake.san), reply: mistake.reply ? san(mistake.reply.san) : "" })}</p>
    <p>{retry || !mistake.right ? t("tryAgain") : t("rightWas", { move: san(mistake.right.san), idea: t(`did.${mistake.right.idea}`) })}</p>
  </div>;
}

/* ---------- Waiting and result ---------- */

function Waiting({ lesson, busy, onStart }: { lesson: LessonState; busy: boolean; onStart: () => void }) {
  const { t, i18n } = useTranslation("lessons");
  const date = new Date(lesson.testDueAt!).toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  return <section className="card" data-testid="lesson-waiting">
    <h2>{lesson.testReady ? t("test.readyTitle") : t("test.waitTitle", { date })}</h2>
    <p>{t(lesson.testReady ? "test.readyBody" : "test.waitBody", { pass: lesson.rules.testPass, days: lesson.rules.testAfterDays })}</p>
    {lesson.testReady && <button type="button" className="btn primary" disabled={busy} onClick={onStart} data-testid="lesson-start-test">{t("test.start")}</button>}
  </section>;
}

function TestResult({ lesson }: { lesson: LessonState }) {
  const { t } = useTranslation("lessons");
  const test = lesson.test!;
  return <section className="card" data-testid="lesson-test-result">
    <h2>{t(test.passed ? "test.passedTitle" : "test.failedTitle", { solved: test.solved, total: test.total })}</h2>
    <p>{t(test.passed ? "test.passedBody" : "test.failedBody", { count: test.days, solved: test.solved, total: test.total, days: lesson.rules.testAfterDays })}</p>
    {lesson.baseline && <p>{t("test.before", { solved: lesson.baseline.solved, total: lesson.baseline.total })}</p>}
    <details><summary>{t("test.review")}</summary><ol className="lesson-review">{test.items.map((i) => <ReviewItem key={i.id} item={i} />)}</ol></details>
  </section>;
}

function ReviewItem({ item }: { item: LessonItem }) {
  const { t } = useTranslation("lessons");
  const names = { strong: t(`color.${item.strong}`), weak: t(`color.${item.strong === "white" ? "black" : "white"}`) };
  return <li>
    <div className="lesson-review-board"><PlayBoard fen={item.mistake?.fen ?? item.startFen} orientation={item.orientation} disabled readOnly onMove={() => false}
      highlight={item.mistake?.right ? { from: item.mistake.right.uci.slice(0, 2), to: item.mistake.right.uci.slice(2, 4) } : undefined} /></div>
    <div><p><strong>{t(item.result === "solved" ? "reviewSolved" : "failed")}</strong></p>
      <p>{t(item.target === "win" ? "answer.isWin" : "answer.isDraw", names)} {t(`why.${item.why}`, names)}</p>
      {item.mistake && <MistakeText mistake={item.mistake} />}</div>
  </li>;
}

/** Hoy: the lesson while it is new or half done. The test, once due, is the coach's pick instead. */
export function LessonBanner({ phase }: { phase: string }) {
  const { t } = useTranslation("lessons");
  const isNew = phase === "start";
  return <section className="card first-banner" data-testid="lesson-banner">
    <p><strong>{t(isNew ? "banner.newTitle" : "banner.resumeTitle")}</strong> {t(isNew ? "banner.newBody" : "banner.resumeBody")}</p>
    <Link className="btn" to="/lessons/opposition">{t(isNew ? "banner.newCta" : "banner.resumeCta")}</Link>
  </section>;
}
