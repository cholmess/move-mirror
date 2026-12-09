import { useTranslation } from "react-i18next";
import type { DrillFeedback, PlanQuestion } from "../api/dailyClient";

const SQUARE = /^[a-h][1-8]$/;

/**
 * "Find the plan" before the move: a couple of board questions (tap a square or pick an answer), what the opponent
 * wants, your plan in your own words, and how sure you are. The board picks squares for the active square question.
 */
export function PlanQuestions({ questions, answers, setAnswers, active, setActive, busy, onSubmit }: {
  questions: PlanQuestion[]; answers: Record<string, string>; setAnswers: (a: Record<string, string>) => void;
  active: string | null; setActive: (id: string | null) => void; busy: boolean; onSubmit: () => void;
}) {
  const { t } = useTranslation("daily");
  const set = (id: string, value: string) => setAnswers({ ...answers, [id]: value });
  const checked = questions.filter(q => q.kind !== "text" && q.id !== "confidence");
  const ready = checked.every(q => q.kind === "square" ? SQUARE.test(answers[q.id] ?? "") : Boolean(answers[q.id])) && Boolean(answers.plan?.trim());
  return <form className="plan-questions" data-testid="plan-questions" onSubmit={e => { e.preventDefault(); if (ready) onSubmit(); }}>
    <p className="muted small">{t("socratic.intro")}</p>
    {questions.map(q => <fieldset key={q.id} className={`plan-q${active === q.id ? " active" : ""}`} data-testid={`plan-q-${q.id}`}>
      <legend>{t(`socratic.q.${q.id}`)}</legend>
      {q.kind === "square" && <div className="btn-row">
        <button type="button" className={`btn${active === q.id ? " primary" : " ghost"} small`} onClick={() => setActive(q.id)} aria-pressed={active === q.id}>
          {answers[q.id] ? t("socratic.picked", { square: answers[q.id] }) : t("socratic.tapBoard")}
        </button>
        <label className="small">{t("socratic.typeSquare")}{" "}
          <input className="mono square-input" maxLength={2} size={3} value={answers[q.id] ?? ""} aria-label={t(`socratic.q.${q.id}`)}
            onChange={e => { const v = e.target.value.toLowerCase(); set(q.id, v); }} pattern="[a-h][1-8]" />
        </label>
      </div>}
      {q.kind === "choice" && <div className="btn-row" role="radiogroup">
        {(q.options ?? []).map(o => <button type="button" key={o} role="radio" aria-checked={answers[q.id] === o}
          className={`btn small${answers[q.id] === o ? " primary" : " ghost"}`} onClick={() => set(q.id, o)}>{t(`socratic.opt.${q.id}.${o}`)}</button>)}
      </div>}
      {q.kind === "text" && <textarea rows={2} maxLength={600} value={answers[q.id] ?? ""} placeholder={t(`socratic.ph.${q.id}`)}
        aria-label={t(`socratic.q.${q.id}`)} onChange={e => set(q.id, e.target.value)} />}
    </fieldset>)}
    <button type="submit" className="btn primary" disabled={busy || !ready} data-testid="plan-submit">{t("socratic.submit")}</button>
    {!ready && <p className="muted small">{t("socratic.needAnswers")}</p>}
  </form>;
}

/** After the move: decision and reasoning told apart, each board answer with the squares that were right. */
export function PlanResult({ plan }: { plan: NonNullable<DrillFeedback["plan"]> }) {
  const { t } = useTranslation("daily");
  const verdict = plan.decisionCorrect
    ? plan.reasoningCorrect === false ? "rightMoveWrongReason" : plan.reasoningCorrect === null ? "rightMoveNoReading" : "both"
    : plan.reasoningCorrect ? "rightReasonWrongMove" : plan.reasoningCorrect === false ? "neither" : "wrongMove";
  return <div className="plan-result" data-testid="plan-result">
    <p><strong>{t(`socratic.verdict.${verdict}`)}</strong></p>
    <ul className="plain-list small">
      {plan.results.map(r => <li key={r.id} className={r.correct ? "ok" : "bad"}>
        {r.correct ? "✓" : "✗"} {t(`socratic.q.${r.id}`)}{" "}
        {r.given ? t("socratic.yours", { answer: label(t, r.id, r.given) }) : t("socratic.noAnswer")}
        {!r.correct && <> · {t("socratic.accepted", { list: r.why ? r.why.accepted.map(a => pieceWhy(t, a)).join(", ") : r.accepted.map(a => label(t, r.id, a)).join(", ") })}</>}
        {!r.correct && r.why && <div className="muted" data-testid={`plan-why-${r.id}`}>{r.given && !r.why.given ? `${t("socratic.worstPawn")} ` : ""}{t("socratic.worstRule")}</div>}
      </li>)}
    </ul>
    {plan.confidence && <p className="muted small">{t("socratic.confidenceWas", { level: t(`socratic.opt.confidence.${plan.confidence}`) })}</p>}
  </div>;
}

function pieceWhy(t: (k: string, o?: Record<string, unknown>) => string, a: { square: string; piece?: string; moves?: number; undeveloped?: boolean }) {
  if (!a.piece) return a.square;
  const piece = t(`pieces.${a.piece}`);
  return a.undeveloped && a.moves ? t("socratic.pieceUndeveloped", { piece, square: a.square }) : t("socratic.pieceWhy", { piece, square: a.square, count: a.moves ?? 0 });
}

function label(t: (k: string) => string, id: string, value: string) {
  return id === "king-safe" ? t(`socratic.opt.king-safe.${value}`) : value;
}
