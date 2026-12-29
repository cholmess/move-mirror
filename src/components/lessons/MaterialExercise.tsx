import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Chess, type Square } from "chess.js";
import { answerLesson, giveUpLesson, hintLesson, moveLesson, nextLessonItem, type LessonState, type MaterialItem, type MaterialMistakeInfo } from "../../api/lessonClient";
import { PlayBoard } from "../PlayBoard";
import { ExerciseHead, PICKED, WRONG, paint, useSan, type ExerciseProps } from "./shared";

const NONE = "none";

/** "The knight on g5", in the forms a sentence needs. */
function usePiece() {
  const { t } = useTranslation("lessons");
  return (piece?: string | null, square?: string | null) => (piece && square ? { piece: t(`material.piece.${piece}`, { square }), pieceAcc: t(`material.pieceAcc.${piece}`, { square }), square } : { piece: "", pieceAcc: "", square: square ?? "" });
}

/** The fact behind the right answer. */
function Why({ item }: { item: MaterialItem }) {
  const { t } = useTranslation("lessons"); const san = useSan(); const piece = usePiece();
  const w = item.whyFacts; if (!w) return null;
  const names = { ...piece(w.piece, w.square), idea: w.idea ? san(w.idea) : "" };
  return <p data-testid="lesson-why">{t(`material.why.${w.key}`, names)}{" "}
    {w.reason ? t(`material.reason.${w.reason}`) : t(`material.safe.${!w.square ? "none" : w.guarded ? "own" : "foe"}`, names)}</p>;
}

/** One question about the board, answered by tapping a piece or saying there is none; then a move that keeps the material. */
export function MaterialExercise({ lesson, item, busy, setLesson, run }: ExerciseProps<MaterialItem>) {
  const { t } = useTranslation("lessons"); const san = useSan(); const piece = usePiece();
  const [picked, setPicked] = useState<string | null>(null);
  const [answered, setAnswered] = useState<boolean | null>(null);
  const [mistake, setMistake] = useState<MaterialMistakeInfo | null>(null);
  const measuring = lesson.phase !== "practice";
  const failed = item.finished && item.result === "failed";
  const lost = failed ? item.mistake : null;
  const showsAnswer = Boolean(item.whyFacts) && !(measuring && item.finished);
  // Only the pieces the question is about can be marked.
  const wanted = item.kind === "take" ? (item.turn === "white" ? "b" : "w") : item.turn === "white" ? "w" : "b";
  function pick(square: string) { const p = new Chess(item.fen).get(square as Square); if (p?.color === wanted && p.type !== "k") setPicked(square); }

  const truth = item.truth && item.truth !== NONE ? item.truth : null;
  // After the move in mind the piece may stand elsewhere: mark where it is on this board.
  const onBoard = truth && item.idea?.to === truth ? item.idea.from : truth;
  const marks = item.needsAnswer ? { ...paint(item.look), ...(picked ? paint([picked], PICKED) : {}) }
    : showsAnswer && onBoard && !(item.finished && !failed) ? paint([onBoard], item.kind === "take" ? undefined : WRONG) : undefined;
  const arrow = lost?.right ? { from: lost.right.uci.slice(0, 2), to: lost.right.uci.slice(2, 4) }
    : item.finished ? undefined : item.arrow ?? (item.kind === "leave" && item.needsAnswer ? item.idea ?? undefined : item.lastMove ?? undefined);

  async function answer(value: string) {
    const r = await run(() => answerLesson(lesson.id, item.id, value));
    if (r) { setAnswered(r.right ?? null); setPicked(null); setLesson(r.lesson); }
  }
  async function play(uci: string) {
    setMistake(null);
    const r = await run(() => moveLesson(lesson.id, item.id, uci));
    if (r) { if (r.mistake && !r.lesson.item?.finished) setMistake(r.mistake as MaterialMistakeInfo); setLesson(r.lesson); }
  }
  const act = async (fn: () => Promise<LessonState>) => { const l = await run(fn); if (l) setLesson(l); };
  const playing = !item.needsAnswer && !item.finished;

  return <section data-testid="lesson-item" data-help={item.help} data-kind={item.kind}>
    <ExerciseHead lesson={lesson} item={item} full={t("material.helpFull")} />
    <div className="daily-grid">
      <div className="daily-board">
        <PlayBoard fen={item.fen} orientation={item.orientation} disabled={busy || !playing} readOnly={!playing} marks={marks} highlight={arrow} pickSquare={item.needsAnswer && !item.finished ? pick : undefined}
          onMove={(from, to, promotion) => { void play(`${from}${to}${promotion ?? ""}`); return true; }} />
      </div>
      <div className="daily-panel">
        {item.own && <p className="muted small" data-testid="lesson-own">{item.own.moveNumber ? t("material.own", { n: item.own.moveNumber }) : t("material.ownNoMove")}</p>}
        {item.needsAnswer && !item.finished && <>
          <p className="muted small">{t("material.turn", { color: t(`color.${item.turn}`) })}</p>
          <p className="daily-prompt" data-testid="lesson-prompt">{t(`material.ask.${item.kind}`, { move: item.idea ? san(item.idea.san) : "" })}</p>
          <p className="muted small" aria-live="polite">{picked ? t("material.picked", { square: picked }) : t("material.how")}</p>
          <div className="btn-row">
            <button type="button" className="btn primary" disabled={busy || !picked} onClick={() => void answer(picked!)} data-testid="lesson-confirm">{t("material.confirm")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void answer(NONE)} data-testid="lesson-none">{t("material.none")}</button>
          </div>
          {item.help === "ask" && item.hint >= 1 && <p className="lesson-hint">{t(`material.look.${item.kind}`)}</p>}
          {item.help === "ask" && item.hint === 2 && <p className="lesson-hint">{t(item.look?.length ? "material.hintSquares" : "material.hintNothing")}</p>}
          {item.counts && item.counts.length > 0 && <ul className="small lesson-counts" data-testid="lesson-counts">{item.counts.map((c) => <li key={c.square}>{t("material.countRow", { piece: piece(c.piece, c.square).piece, attackers: c.attackers, guards: c.guards })}</li>)}</ul>}
          {item.counts?.length === 0 && item.hint >= 3 && <p className="lesson-hint">{t("material.hintNothing")}</p>}
        </>}
        {playing && <>
          {answered === true && !mistake && <p className="status status-completed">{t("material.right")}</p>}
          {answered === false && <p className="status status-failed" data-testid="lesson-wrong-answer">{t("material.wrong")}</p>}
          {showsAnswer && <Why item={item} />}
          <p className="daily-prompt" data-testid="lesson-prompt">{t(`material.prompt.${item.kind}`)}</p>
          {item.arrow && <p className="lesson-hint">{t("material.hintMove")}</p>}
          {mistake && <MaterialMistake mistake={mistake} retry />}
          {item.own && busy && <p className="muted small" role="status">{t("material.checking")}</p>}
        </>}
        {item.finished && measuring && <p data-testid="lesson-saved">{t("saved")}</p>}
        {item.finished && !measuring && <div aria-live="polite" data-testid="lesson-feedback" data-result={item.result ?? undefined}>
          <p className={item.result === "unchecked" ? "status" : failed || item.reason === "corrected" ? "status status-failed" : "status status-completed"}>{failed ? t("failed") : t(item.kind === "take" && item.reason === "kept" ? "material.solvedTake" : `material.solved.${item.reason}`)}</p>
          {lost ? <MaterialMistake mistake={lost} /> : <>{failed && <p>{t(`material.failedBy.${item.reason}`)}</p>}<Why item={item} /></>}
          {!failed && ["kept", "unchecked"].includes(item.reason ?? "") && item.best && !item.playedBest && <p className="muted small">{t("material.better", { move: san(item.best.san) })}</p>}
          {failed && <p className="muted small">{t("comesBack")}</p>}
          {!failed && item.help === "ask" && <p className="muted small">{item.hintsUsed ? t("hintsUsed", { count: item.hintsUsed }) : t("noHints")}</p>}
        </div>}
        <div className="btn-row">
          {item.finished && <button type="button" className="btn primary" disabled={busy} onClick={() => void act(() => nextLessonItem(lesson.id, item.id))} data-testid="lesson-next">{t("next")}</button>}
          {item.canHint && <button type="button" className="btn" disabled={busy} onClick={() => void act(() => hintLesson(lesson.id, item.id))} data-testid="lesson-hint">{t(item.hint ? "hint.more" : "hint.first")}</button>}
          {!item.finished && item.help === "none" && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act(() => giveUpLesson(lesson.id, item.id))} data-testid="lesson-give-up">{t("giveUp")}</button>}
        </div>
      </div>
    </div>
  </section>;
}

/** What the move allowed. When the player can try again, a good move stays hidden. */
function MaterialMistake({ mistake, retry = false }: { mistake: MaterialMistakeInfo; retry?: boolean }) {
  const { t } = useTranslation("lessons"); const san = useSan(); const piece = usePiece();
  return <div className="lesson-mistake" data-testid="lesson-mistake" aria-live="polite">
    <p>{t(`material.mistake.${mistake.reason}`, { ...piece(mistake.piece, mistake.square), move: san(mistake.san), reply: mistake.reply ? san(mistake.reply.san) : "" })}</p>
    <p>{retry ? t("tryAgain") : t("material.rightWas", { move: san(mistake.right.san) })}</p>
  </div>;
}

export function MaterialReview({ item }: { item: MaterialItem }) {
  const { t } = useTranslation("lessons"); const san = useSan();
  return <><p className="muted small">{t(`material.ask.${item.kind}`, { move: item.idea ? san(item.idea.san) : "" })}</p><Why item={item} />{item.mistake && <MaterialMistake mistake={item.mistake} />}</>;
}
