import { useState } from "react";
import { useTranslation } from "react-i18next";
import { answerLesson, giveUpLesson, hintLesson, moveLesson, nextLessonItem, type LessonResult, type LessonState, type OppositionItem, type OppositionMistakeInfo as LessonMistake } from "../../api/lessonClient";
import { PlayBoard } from "../PlayBoard";
import { ExerciseHead, paint, useSan, type ExerciseProps } from "./shared";

/** King and pawn against king: say win or draw, then play it out. */
function AnswerButtons({ strong, disabled, onPick }: { strong: "white" | "black"; disabled: boolean; onPick: (v: LessonResult) => void }) {
  const { t } = useTranslation("lessons");
  return <div className="btn-row">
    <button type="button" className="btn" disabled={disabled} onClick={() => onPick("win")} data-testid="lesson-answer-win">{t("opposition.answer.win", { color: t(`color.${strong}`) })}</button>
    <button type="button" className="btn" disabled={disabled} onClick={() => onPick("draw")} data-testid="lesson-answer-draw">{t("opposition.answer.draw")}</button>
  </div>;
}

export function OppositionExercise({ lesson, item, busy, setLesson, run }: ExerciseProps<OppositionItem>) {
  const { t } = useTranslation("lessons");
  const san = useSan();
  const [mistake, setMistake] = useState<LessonMistake | null>(null);
  const [answered, setAnswered] = useState<boolean | null>(null);
  const measuring = lesson.phase !== "practice";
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
    if (r) { if (r.mistake && !r.lesson.item?.finished) setMistake(r.mistake as LessonMistake); setLesson(r.lesson); }
  }
  const act = async (fn: () => Promise<LessonState>) => { const l = await run(fn); if (l) setLesson(l); };

  return <section data-testid="lesson-item" data-help={item.help}>
    <ExerciseHead lesson={lesson} item={item} full={t("opposition.helpFull")} />
    <div className="daily-grid">
      <div className="daily-board">
        <PlayBoard fen={lost?.fen ?? item.fen} orientation={item.orientation} disabled={busy || item.needsAnswer || item.finished} readOnly={item.needsAnswer || item.finished} marks={marks} highlight={arrow}
          onMove={(from, to, promotion) => { void play(`${from}${to}${promotion ?? ""}`); return true; }} />
      </div>
      <div className="daily-panel">
        {item.needsAnswer && <>
          <p className="daily-prompt">{t("opposition.answer.turn", { color: t(`color.${item.turn}`) })} {t("opposition.answer.ask", { color: names.strong })}</p>
          <AnswerButtons strong={item.strong} disabled={busy} onPick={(v) => void answer(v)} />
        </>}
        {!item.needsAnswer && !item.finished && <>
          {answered === true && !item.movesSan.length && <p className="status status-completed">{t("learn.right")}</p>}
          {answered === false && (item.ownMoves ?? 0) === 0 && <p className="status status-failed" data-testid="lesson-wrong-answer">{t(item.target === "win" ? "opposition.answer.wrongWin" : "opposition.answer.wrongDraw", names)} {t(`opposition.why.${item.why}`, names)}</p>}
          <p className="daily-prompt" data-testid="lesson-prompt">{t(item.target === "win" ? "opposition.prompt.win" : "opposition.prompt.draw", { ...names, n: item.holdMoves })}</p>
          {item.target === "draw" && <p className="muted small">{t("opposition.prompt.held", { done: item.ownMoves, n: item.holdMoves })}</p>}
          {item.idea && <p className="lesson-hint" data-testid="lesson-idea">{t(`opposition.idea.${item.target}.${item.idea}`)}</p>}
          {item.help === "ask" && item.hint === 1 && <p className="lesson-hint">{t(`opposition.hint.look.${item.target}`)}</p>}
          {item.help === "ask" && item.hint === 2 && <p className="lesson-hint">{t("opposition.hint.squares")}</p>}
          {mistake && <OppositionMistake mistake={mistake} retry />}
        </>}
        {item.finished && measuring && <p data-testid="lesson-saved">{t("saved")}</p>}
        {item.finished && !measuring && <div aria-live="polite" data-testid="lesson-feedback" data-result={item.result ?? undefined}>
          <p className={failed ? "status status-failed" : "status status-completed"}>{failed ? t("failed") : t(`opposition.solved.${item.reason}`, names)}</p>
          {lost ? <OppositionMistake mistake={lost} /> : failed && <p>{t(`opposition.failedBy.${item.reason}`)} {t(item.target === "win" ? "opposition.answer.isWin" : "opposition.answer.isDraw", names)} {t(`opposition.why.${item.why}`, names)}</p>}
          {!failed && <p>{t(`opposition.why.${item.why}`, names)}</p>}
          {failed && <p className="muted small">{t("comesBack")}</p>}
          {!failed && item.help === "ask" && <p className="muted small">{item.hintsUsed ? t("hintsUsed", { count: item.hintsUsed }) : t("noHints")}</p>}
        </div>}
        {item.movesSan.length > 0 && <p className="mono small lesson-moves">{item.movesSan.map(san).join(" ")}</p>}
        <div className="btn-row">
          {item.finished && <button type="button" className="btn primary" disabled={busy} onClick={() => void act(() => nextLessonItem(lesson.id, item.id))} data-testid="lesson-next">{t("next")}</button>}
          {item.canHint && <button type="button" className="btn" disabled={busy} onClick={() => void act(() => hintLesson(lesson.id, item.id))} data-testid="lesson-hint">{t(item.hint ? "hint.more" : "hint.first")}</button>}
          {!item.finished && item.help === "none" && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act(() => giveUpLesson(lesson.id, item.id))} data-testid="lesson-give-up">{t("giveUp")}</button>}
        </div>
      </div>
    </div>
  </section>;
}

/** What the move allowed, with the reply that proves it. When the player can try again, the right move stays hidden. */
export function OppositionMistake({ mistake, retry = false }: { mistake: LessonMistake; retry?: boolean }) {
  const { t } = useTranslation("lessons");
  const san = useSan();
  return <div className="lesson-mistake" data-testid="lesson-mistake" aria-live="polite">
    <p>{t(`opposition.mistake.${mistake.reason}`, { move: san(mistake.san), reply: mistake.reply ? san(mistake.reply.san) : "" })}</p>
    <p>{retry || !mistake.right ? t("tryAgain") : t("rightWas", { move: san(mistake.right.san), idea: t(`opposition.did.${mistake.right.idea}`) })}</p>
  </div>;
}

/** The same position in the review of a finished test. */
export function OppositionReview({ item }: { item: OppositionItem }) {
  const { t } = useTranslation("lessons");
  const names = { strong: t(`color.${item.strong}`), weak: t(`color.${item.strong === "white" ? "black" : "white"}`) };
  return <>
    <p>{t(item.target === "win" ? "opposition.answer.isWin" : "opposition.answer.isDraw", names)} {t(`opposition.why.${item.why}`, names)}</p>
    {item.mistake && <OppositionMistake mistake={item.mistake} />}
  </>;
}
