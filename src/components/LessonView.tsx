import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Chess } from "chess.js";
import { LEARN_STEPS as MATERIAL_STEPS } from "@shared/lessons/material-content.js";
import { LEARN_STEPS as OPPOSITION_STEPS } from "@shared/lessons/opposition-content.js";
import { fetchLesson, saveLessonStep, skipLesson, startLesson, startLessonTest, type LessonItem, type LessonResult, type LessonState } from "../api/lessonClient";
import { MaterialExercise, MaterialReview } from "./lessons/MaterialExercise";
import { OppositionExercise, OppositionReview } from "./lessons/OppositionExercise";
import { WRONG, paint, useSan, type ExerciseProps } from "./lessons/shared";
import { PlayBoard } from "./PlayBoard";

type LearnStep = {
  id: string; kind: "squares" | "question" | "line" | "contrast" | "summary"; fen?: string; squares?: string[]; options?: string[]; answer?: string;
  result?: LessonResult; moves?: string[]; asks?: Record<number, { also: string[] }>; notes?: number[]; last?: string; idea?: string;
};
/** What each lesson brings to the shared page: its teaching steps, its exercise and how a tested position is reviewed. */
const LESSONS: Record<string, { steps: LearnStep[]; Exercise: ComponentType<ExerciseProps<any>>; Review: ComponentType<{ item: any }> }> = {
  opposition: { steps: OPPOSITION_STEPS as unknown as LearnStep[], Exercise: OppositionExercise, Review: OppositionReview },
  material: { steps: MATERIAL_STEPS as unknown as LearnStep[], Exercise: MaterialExercise, Review: MaterialReview },
};
const arrowOf = (uci?: string | null) => (uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4) } : undefined);
const IN_PROGRESS = ["learn", "practice"];
const PARTS = ["baseline", "learn", "practice", "test"] as const;
const partOf = (l: LessonState) => (l.phase === "start" ? 0 : l.phase === "waiting" || l.phase === "test" ? 3 : l.phase === "passed" ? 4 : PARTS.indexOf(l.phase as "learn"));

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

  const now = partOf(lesson); const { Exercise } = LESSONS[lesson.id];
  return <div className="page lesson-page" data-testid="lesson" data-phase={lesson.phase}>
    <header className="lesson-head">
      <h1>{t(`${lesson.id}.title`)}</h1>
      <ol className="lesson-parts" aria-label={t("parts.label")}>{PARTS.map((p, i) => <li key={p} className={i < now ? "is-done" : i === now ? "is-now" : ""} aria-current={i === now ? "step" : undefined}>{t(`parts.${p}`)}</li>)}</ol>
    </header>
    {message}
    {lesson.phase === "start" && <section className="card" data-testid="lesson-start">
      <p className="lede">{t(`${lesson.id}.lede`)}</p>
      <ol className="lesson-plan">{(t(`${lesson.id}.plan`, { returnObjects: true, days: lesson.rules.testAfterDays }) as string[]).map((s) => <li key={s}>{s}</li>)}</ol>
      <p className="muted small">{t(`${lesson.id}.time`)}</p>
      <button type="button" className="btn primary" disabled={busy} onClick={() => void load(() => startLesson(lessonId))} data-testid="lesson-begin">{t("begin")}</button>
    </section>}
    {lesson.doneToday && IN_PROGRESS.includes(lesson.phase) && <p className="lesson-today" data-testid="lesson-part-done">{t("partDone")} <Link to="/daily">{t("backToday")}</Link></p>}
    {(lesson.phase === "learn" || lesson.phase === "practice") && lesson.known.length > 0 && !lesson.test && <Known lesson={lesson} busy={busy} onSkip={() => void load(() => skipLesson(lessonId))} />}
    {lesson.phase === "learn" && <Learn lesson={lesson} busy={busy} onStep={(n) => load(() => saveLessonStep(lessonId, n))} />}
    {lesson.phase === "practice" && lesson.test && !lesson.test.passed && lesson.item && !lesson.item.movesSan.length && <TestResult lesson={lesson} />}
    {lesson.item && <Exercise key={lesson.item.id} lesson={lesson} item={lesson.item} busy={busy} setLesson={setLesson} run={run} />}
    {(lesson.phase === "waiting" || lesson.phase === "passed") && <>
      {lesson.phase === "waiting" && <Waiting lesson={lesson} busy={busy} onStart={() => void load(() => startLessonTest(lessonId))} />}
      {lesson.test && (lesson.phase === "passed" || lesson.exhausted.length > 0) && <TestResult lesson={lesson} />}
      {!lesson.testReady && <section className="card"><Summary lessonId={lesson.id} steps={LESSONS[lesson.id].steps} /></section>}
      <Link className="btn ghost" to="/daily">{t("backToday")}</Link>
    </>}
  </div>;
}

/** What the starting point already showed, and the way past it when nothing is left to practise. */
function Known({ lesson, busy, onSkip }: { lesson: LessonState; busy: boolean; onSkip: () => void }) {
  const { t } = useTranslation("lessons");
  const ideas = <ul>{lesson.known.map((id) => <li key={id}>{t(`${lesson.id}.ideas.${id}`)}</li>)}</ul>;
  return <section className="card" data-testid="lesson-known">
    <h2>{t(lesson.canSkip ? "known.allTitle" : "known.title")}</h2>
    {ideas}
    <p>{t(lesson.canSkip ? "known.allBody" : "known.body", { days: lesson.rules.testAfterDays })}</p>
    {lesson.canSkip && <button type="button" className="btn primary" disabled={busy} onClick={onSkip} data-testid="lesson-skip">{t("known.skip")}</button>}
  </section>;
}

/* ---------- Teaching ---------- */

function Learn({ lesson, busy, onStep }: { lesson: LessonState; busy: boolean; onStep: (n: number) => Promise<void> }) {
  const { t } = useTranslation("lessons");
  const steps = LESSONS[lesson.id].steps; const text = `${lesson.id}.steps`;
  const [index, setIndex] = useState(Math.min(lesson.learnStep, steps.length - 1));
  const [done, setDone] = useState(false);
  const step = steps[index];
  // A step already completed can be left without answering it again.
  const ready = done || index < lesson.learnStep || step.kind === "summary";
  function go(to: number) { setDone(false); setIndex(Math.min(to, steps.length - 1)); window.scrollTo?.(0, 0); }
  return <section data-testid="lesson-learn" data-step={step.id}>
    <p className="muted small">{t("learn.count", { n: index + 1, total: steps.length })}</p>
    <h2>{t(`${text}.${step.id}.title`)}</h2>
    {step.kind === "squares" && <SquaresStep key={step.id} step={step} text={`${text}.${step.id}`} onDone={() => setDone(true)} />}
    {step.kind === "question" && <QuestionStep key={step.id} step={step} text={`${text}.${step.id}`} onDone={() => setDone(true)} />}
    {step.kind === "line" && <LineStep key={step.id} step={step} text={`${text}.${step.id}`} lessonId={lesson.id} onDone={() => setDone(true)} />}
    {step.kind === "contrast" && <ContrastStep key={step.id} step={step} text={`${text}.${step.id}`} lessonId={lesson.id} onDone={() => setDone(true)} />}
    {step.kind === "summary" && <div className="card"><Summary lessonId={lesson.id} steps={steps} /></div>}
    <div className="btn-row lesson-nav">
      {index > 0 && <button type="button" className="btn ghost" onClick={() => go(index - 1)}>{t("learn.back")}</button>}
      <button type="button" className="btn primary" disabled={!ready || busy} data-testid="lesson-next-step"
        onClick={() => void onStep(index + 1).then(() => go(index + 1))}>{step.kind === "summary" ? t("learn.toPractice") : t("learn.next")}</button>
      {!ready && <span className="muted small">{t(`learn.todo.${step.kind}`)}</span>}
    </div>
  </section>;
}

type StepProps = { step: LearnStep; text: string; onDone: () => void };

function StepText({ text }: { text: string }) {
  const { t } = useTranslation("lessons");
  return <>{(t(`${text}.body`, { returnObjects: true }) as string[]).map((p) => <p key={p}>{p}</p>)}</>;
}

/** The player finds the key squares on the board. */
function SquaresStep({ step, text, onDone }: StepProps) {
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
    <div className="daily-board"><PlayBoard fen={step.fen!} orientation="white" disabled readOnly onMove={() => false} pickSquare={pick} highlight={arrowOf(step.idea)} marks={{ ...paint(found), ...(wrong ? paint([wrong], WRONG) : {}) }} /></div>
    <div className="daily-panel">
      <StepText text={text} />
      <p className="daily-prompt">{t(`${text}.ask`)}</p>
      <p aria-live="polite" className={all ? "status status-completed" : wrong ? "status status-failed" : "muted"} data-testid="lesson-squares">
        {all ? t(`${text}.found`) : wrong ? t(`${text}.wrong`, { square: wrong }) : t("learn.squaresLeft", { n: found.length, total: step.squares!.length })}</p>
    </div>
  </div>;
}

function QuestionStep({ step, text, onDone }: StepProps) {
  const { t } = useTranslation("lessons");
  const [picked, setPicked] = useState<string | null>(null);
  const right = picked === step.answer;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={step.fen!} orientation="white" disabled readOnly onMove={() => false} marks={paint(step.squares)} /></div>
    <div className="daily-panel">
      <StepText text={text} />
      <p className="daily-prompt">{t(`${text}.ask`)}</p>
      <div className="btn-row">{step.options!.map((o) => <button type="button" key={o} className="btn" disabled={picked !== null} onClick={() => { setPicked(o); onDone(); }} data-testid={`lesson-option-${o}`}>{t(`${text}.options.${o}`)}</button>)}</div>
      {picked && <div aria-live="polite"><p className={right ? "status status-completed" : "status status-failed"}>{t(right ? "learn.right" : "learn.notQuite")}</p><p>{t(`${text}.explain`)}</p></div>}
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
function LineStep({ step, text, onDone, lessonId }: StepProps & { lessonId: string }) {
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
  const last = ply > 0 ? step.moves![ply - 1] : step.last ?? null;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={fens[ply]} orientation={step.result === "draw" ? "black" : "white"} disabled={!ask} readOnly={!ask} onMove={play}
      highlight={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : undefined} marks={step.id === "attack" && ply < 8 ? paint(["c6", "d6", "e6"]) : undefined} /></div>
    <div className="daily-panel">
      {ply === 0 && <StepText text={text} />}
      <MoveText sans={sans} first={first} upTo={ply} />
      <p className={ask ? "daily-prompt" : ""} aria-live="polite" data-testid="lesson-note">{t(`${text}.notes.${note}`)}</p>
      {feedback === "wrong" && <p className="status status-failed" data-testid="lesson-line-wrong">{t(`${text}.wrong.${ply}`)}</p>}
      {feedback === "also" && <p className="status status-completed">{t(`${lessonId}.also`)}</p>}
      <div className="btn-row">
        <button type="button" className="btn ghost" disabled={ply === 0} onClick={() => { setFeedback(null); to(ply - 1); }}>{t("learn.prevMove")}</button>
        {!ask && !end && <button type="button" className="btn" onClick={() => { setFeedback(null); to(ply + 1); }} data-testid="lesson-next-move">{t("learn.nextMove")}</button>}
        {feedback === "wrong" && <button type="button" className="btn" onClick={() => { setFeedback(null); to(ply + 1); }}>{t("learn.showMove")}</button>}
      </div>
    </div>
  </div>;
}

/** Almost the same position, with one difference: the player says what changes before seeing it. */
function ContrastStep({ step, text, onDone, lessonId }: StepProps & { lessonId: string }) {
  const { t } = useTranslation("lessons");
  const { fens, sans, first } = useLine(step);
  const [picked, setPicked] = useState<string | null>(null);
  const right = step.answer ?? step.result;
  const [ply, setPly] = useState(0);
  const last = ply > 0 ? step.moves![ply - 1] : null;
  return <div className="daily-grid">
    <div className="daily-board"><PlayBoard fen={fens[ply]} orientation="white" disabled readOnly onMove={() => false} highlight={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : undefined} /></div>
    <div className="daily-panel">
      <StepText text={text} />
      <p className="daily-prompt">{step.options ? t(`${lessonId}.steps.contrastAsk`) : t("opposition.answer.ask", { color: t("color.white") })}</p>
      <div className="btn-row">{(step.options ?? ["win", "draw"]).map((o) => <button type="button" key={o} className="btn" disabled={picked !== null} onClick={() => { setPicked(o); onDone(); }} data-testid={`lesson-answer-${o}`}>
        {step.options ? t(`${lessonId}.steps.contrastOptions.${o}`) : t(`opposition.answer.${o}`, { color: t("color.white") })}</button>)}</div>
      {picked && <div aria-live="polite" data-testid="lesson-contrast-explain">
        <p className={picked === right ? "status status-completed" : "status status-failed"}>{t(picked === right ? "learn.right" : "learn.notQuite")}</p>
        <p>{t(`${text}.explain`)}</p>
        <MoveText sans={sans} first={first} upTo={ply} />
        <div className="btn-row">
          <button type="button" className="btn ghost" disabled={ply === 0} onClick={() => setPly(ply - 1)}>{t("learn.prevMove")}</button>
          <button type="button" className="btn" disabled={ply === step.moves!.length} onClick={() => setPly(ply + 1)} data-testid="lesson-next-move">{t("learn.nextMove")}</button>
        </div>
      </div>}
    </div>
  </div>;
}

function Summary({ lessonId, steps }: { lessonId: string; steps: LearnStep[] }) {
  const { t } = useTranslation("lessons");
  const text = `${lessonId}.steps.${steps.at(-1)!.id}`;
  return <div data-testid="lesson-summary">
    <h3>{t(`${text}.lead`)}</h3>
    <ol className="lesson-plan">{(t(`${text}.questions`, { returnObjects: true }) as string[]).map((q) => <li key={q}>{q}</li>)}</ol>
    <p>{t(`${text}.defend`)}</p>
  </div>;
}

/* ---------- Waiting and result ---------- */

function Waiting({ lesson, busy, onStart }: { lesson: LessonState; busy: boolean; onStart: () => void }) {
  const { t, i18n } = useTranslation("lessons");
  const date = new Date(lesson.testDueAt!).toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  const missing = lesson.exhausted.length > 0 && <div data-testid="lesson-exhausted"><p>{t("test.exhausted")}</p><ul>{lesson.exhausted.map((id) => <li key={id}>{t(`${lesson.id}.ideas.${id}`)}</li>)}</ul></div>;
  if (!lesson.rules.testTotal) return <section className="card" data-testid="lesson-waiting"><h2>{t("test.exhaustedTitle")}</h2>{missing}</section>;
  return <section className="card" data-testid="lesson-waiting">
    <h2>{lesson.testReady ? t("test.readyTitle") : t("test.waitTitle", { date })}</h2>
    <p>{t(lesson.testReady ? "test.readyBody" : lesson.skipped ? "test.waitBodyKnown" : "test.waitBody", { total: lesson.rules.testTotal, pass: lesson.rules.passPerIdea, per: lesson.rules.perIdea })}</p>
    {missing}
    {lesson.testReady && <button type="button" className="btn primary" disabled={busy} onClick={onStart} data-testid="lesson-start-test">{t("test.start")}</button>}
  </section>;
}

/** The result idea by idea: one that failed is not hidden by the others. */
function TestResult({ lesson }: { lesson: LessonState }) {
  const { t } = useTranslation("lessons");
  const test = lesson.test!; const { Review } = LESSONS[lesson.id];
  const score = (x?: { solved: number; total: number }) => (x ? t("test.table.score", x) : "—");
  return <section className="card" data-testid="lesson-test-result">
    <h2>{t(test.passed ? "test.passedTitle" : "test.failedTitle")}</h2>
    <p>{test.passed ? t(lesson.skipped ? "test.passedBodyKnown" : "test.passedBody", { count: test.days }) : t(lesson.phase === "waiting" ? "test.partBody" : "test.failedBody", { days: lesson.rules.testAfterDays })}</p>
    <table className="lesson-ideas small" data-testid="lesson-ideas">
      <thead><tr><th scope="col">{t("test.table.idea")}</th><th scope="col">{t("test.table.before")}</th><th scope="col">{t("test.table.test")}</th><th scope="col">{t("test.table.result")}</th></tr></thead>
      <tbody>{lesson.ideas.map((idea) => { const now = test.ideas.find((x) => x.id === idea.id); return <tr key={idea.id} data-idea={idea.id} data-passed={Boolean(idea.passedAt)}>
        <th scope="row">{t(`${lesson.id}.ideas.${idea.id}`)}</th><td>{score(lesson.baseline?.ideas.find((x) => x.id === idea.id))}</td><td>{score(now)}</td>
        <td>{t(!idea.passedAt ? (lesson.exhausted.includes(idea.id) ? "test.table.noNew" : "test.table.again") : now ? "test.table.passed" : "test.table.earlier")}</td></tr>; })}</tbody>
    </table>
    <details><summary>{t("test.review")}</summary><ol className="lesson-review">{test.items.map((i) => <li key={i.id}>
      <ReviewBoard item={i} /><div><p><strong>{t(i.result === "solved" ? "reviewSolved" : "failed")}</strong></p><Review item={i} /></div></li>)}</ol></details>
  </section>;
}

function ReviewBoard({ item }: { item: LessonItem }) {
  return <div className="lesson-review-board"><PlayBoard fen={item.mistake?.fen ?? item.startFen} orientation={item.orientation} disabled readOnly onMove={() => false} highlight={arrowOf(item.mistake?.right?.uci)} /></div>;
}
