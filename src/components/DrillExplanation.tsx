import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMoveForDisplay } from "../i18n/presenters";
import { sendExplanationFeedback, type ExplainFacts, type ExplainResult, type LessonMove, type PlanLesson } from "../api/dailyClient";

/** Checked summary from board facts, plus AI wording when it passed verification against the same lines. */
export function FactsSummary({ facts }: { facts: ExplainFacts }) {
  const { t } = useTranslation("daily");
  const piece = (p: string) => t(`pieces.${p}`);
  const parts: string[] = [];
  if (facts.candidateSan && facts.punish?.firstSan) {
    let s = t("explain.candidateAllows", { candidate: facts.candidateSan, reply: facts.punish.firstSan });
    if (facts.punish.firstCaptures && facts.punish.firstCaptureSquare) s += t("explain.captures", { piece: piece(facts.punish.firstCaptures), square: facts.punish.firstCaptureSquare });
    if (facts.punish.firstIsMate) s += t("explain.mate"); else if (facts.punish.firstIsCheck) s += t("explain.check");
    parts.push(s + ".");
    if (facts.punish.attackedAfter.length >= 2) parts.push(t("explain.fork", { list: facts.punish.attackedAfter.map(a => `${piece(a.piece)} ${a.square}`).join(", ") }));
    if (facts.punish.materialSwing >= 2 && !facts.punish.endsInMate) parts.push(t("explain.material", { count: facts.punish.materialSwing }));
    if (facts.best?.firstSan) parts.push(t("explain.best", { move: facts.best.firstSan }));
    parts.push(t("explain.habit"));
  } else if (facts.best) {
    parts.push(t("explain.solution", { line: facts.best.san.join(" ") }));
    if (facts.best.endsInMate) parts.push(t("explain.solutionMate"));
    else if (facts.best.materialSwing >= 2) parts.push(t("explain.solutionMaterial", { count: facts.best.materialSwing }));
  }
  return <p data-testid="facts-summary">{parts.join(" ")}</p>;
}

/**
 * Checked lesson after a plan card, from engine lines replayed with chess.js (no AI): why the engine's move, what the
 * move made does instead, and one idea to remember.
 */
export function PlanLessonView({ lesson }: { lesson: PlanLesson }) {
  const { t } = useTranslation("daily");
  const piece = (p: string) => t(`pieces.${p}`);
  const fm = (san: string) => formatMoveForDisplay(san);
  const attacks = (m: LessonMove) => {
    if (!m.targets.length) return t("lesson.attacksNone", { move: fm(m.san) });
    const list = m.targets.map(x => t("lesson.target", { piece: piece(x.piece), square: x.square, by: piece(x.by.piece), bySquare: x.by.square })).join(t("lesson.and"));
    return t(m.targets.length >= 2 ? "lesson.attacksMany" : "lesson.attacksOne", { move: fm(m.san), list });
  };
  const { best, played, idea } = lesson;
  if (!best) return null;
  const bestLine = best.line.map(fm).join(" ");
  const playedLine = played?.line.map(fm).join(" ") ?? "";
  const playedMaterial = !played || played.delta === null || played.line.length < 2 ? null
    : played.delta === 0 ? t("lesson.level", { line: playedLine })
    : played.delta < 0 ? t("lesson.down", { line: playedLine, count: -played.delta })
    : best.delta !== null && best.delta > played.delta ? t("lesson.up", { line: playedLine, count: played.delta, best: fm(best.san) }) : null;
  return <div className="plan-lesson" data-testid="plan-lesson">
    <h3 className="small">{t("lesson.title", { move: fm(best.san) })}</h3>
    <p className="small">{attacks(best)}{" "}
      {best.mate ? t("lesson.mate", { line: bestLine }) : best.delta !== null && best.delta > 0 ? t("lesson.winsMaterial", { line: bestLine, count: best.delta }) : null}</p>
    {played && <>
      <h3 className="small">{t("lesson.yours", { move: fm(played.san) })}</h3>
      <p className="small" data-testid="plan-lesson-played">{attacks(played)}{playedMaterial ? <> {playedMaterial}</> : null}</p>
    </>}
    {idea && <p className="small" data-testid="plan-lesson-idea"><strong>{t("lesson.ideaTitle")}:</strong> {t(`lesson.idea.${idea}`)}</p>}
  </div>;
}

export function DrillExplanation({ load, showFacts = true, autoLoad = false }: { load: () => Promise<ExplainResult>; showFacts?: boolean; autoLoad?: boolean }) {
  const { t } = useTranslation("daily");
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [result, setResult] = useState<ExplainResult | null>(null);
  const start = () => { setState("loading"); load().then(r => { setResult(r); setState("done"); }).catch(() => setState("error")); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoLoad && state === "idle") start(); }, [autoLoad]);
  if (state === "idle") return <button type="button" className="btn ghost" onClick={start}>{t("explain.show")}</button>;
  if (state === "loading") return <p className="muted small" aria-live="polite">{t("explain.loading")}</p>;
  if (state === "error" || !result) return <p className="muted small">{t("explain.status.unavailable")}</p>;
  return <div className="card drill-explain" data-testid="drill-explanation">
    {showFacts && result.facts && <><h3 className="small muted">{t("explain.template")}</h3><FactsSummary facts={result.facts} /></>}
    {result.lesson && <PlanLessonView lesson={result.lesson} />}
    {result.llm.status === "ok" && result.llm.assessment && <p className="small" data-testid="plan-assessment">{result.llm.assessment.planMatchesEngine ? t("socratic.assess.matches")
      : !result.lesson?.played ? (result.llm.assessment.alternativeValid ? t("socratic.assess.alternative") : t("socratic.assess.missed"))
      : result.llm.assessment.alternativeValid ? t("socratic.assessWrongMove") : t("socratic.assess.missed")}</p>}
    {result.llm.text
      ? <><h3 className="small muted">{t("explain.ai")}</h3><p data-testid="ai-explanation">{result.llm.text}</p></>
      : !result.lesson?.best && <p className="muted small">{t(`explain.status.${result.llm.status}`, { defaultValue: t("explain.status.unavailable") })}</p>}
    {result.llm.explanationId && <ExplanationFeedback explanationId={result.llm.explanationId} />}
  </div>;
}

function ExplanationFeedback({ explanationId }: { explanationId: string }) {
  const { t } = useTranslation("daily");
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"open" | "sending" | "sent" | "error">("open");
  if (state === "sent") return <p className="muted small" role="status">{t("explain.feedback.thanks")}</p>;
  const send = (value: boolean) => {
    setState("sending");
    sendExplanationFeedback(explanationId, value, comment).then(() => setState("sent")).catch(() => setState("error"));
  };
  return <div className="explain-feedback" data-testid="explanation-feedback">
    <span className="small muted">{t("explain.feedback.question")}</span>{" "}
    <button type="button" className={`btn ghost small${helpful === true ? " active" : ""}`} aria-pressed={helpful === true} onClick={() => setHelpful(true)}>{t("explain.feedback.helpful")}</button>{" "}
    <button type="button" className={`btn ghost small${helpful === false ? " active" : ""}`} aria-pressed={helpful === false} onClick={() => setHelpful(false)}>{t("explain.feedback.notHelpful")}</button>
    {helpful !== null && <form className="explain-feedback-form" onSubmit={(e) => { e.preventDefault(); send(helpful); }}>
      <input type="text" maxLength={200} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t("explain.feedback.commentPlaceholder")} aria-label={t("explain.feedback.commentLabel")} />{" "}
      <button type="submit" className="btn primary small" disabled={state === "sending"}>{t("explain.feedback.send")}</button>
    </form>}
    {state === "error" && <p className="muted small" role="alert">{t("explain.feedback.error")}</p>}
  </div>;
}
