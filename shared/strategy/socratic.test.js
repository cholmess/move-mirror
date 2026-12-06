import { describe, expect, it } from "vitest";
import { checkPlanAnswers, kingDanger, opponentHoles, pieceActivity, planGrade, planQuestions, verifyPlanFeedback } from "./socratic.js";

const MID = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const ENDGAME = "8/5k2/8/3p4/3P4/8/8/6K1 w - - 0 50";

describe("socratic find-the-plan questions", () => {
  it("ranks the least active pieces first", () => {
    const act = pieceActivity(MID, "w");
    expect(act[0].ratio).toBeLessThanOrEqual(act.at(-1).ratio);
    expect(act.every(a => ["n", "b", "r", "q"].includes(a.piece))).toBe(true);
  });

  it("asks a board question that fits the theme, then the player's words and confidence", () => {
    const qs = planQuestions({ fen: START, theme: "development" });
    expect(qs[0]).toMatchObject({ id: "undeveloped", kind: "square" });
    expect(qs[0].accepted).toEqual(expect.arrayContaining(["b1", "g1", "c1", "f1"]));
    expect(qs.filter(q => ["square", "choice"].includes(q.kind) && q.accepted).length).toBeLessThanOrEqual(2);
    expect(qs.slice(-3).map(q => q.id)).toEqual(["opponent-idea", "plan", "confidence"]);
  });

  it("asks where the king goes in a king endgame, with every square towards the centre accepted", () => {
    const qs = planQuestions({ fen: ENDGAME, theme: "endgame-king" });
    expect(qs[0].id).toBe("king-target");
    expect(qs[0].accepted).toEqual(expect.arrayContaining(["f2"]));
    expect(qs[0].accepted).not.toContain("h1");
  });

  it("reads king danger and enemy holes from the board", () => {
    expect(kingDanger(START, "w")).toMatchObject({ attackers: 0, needsAttention: false });
    expect(Array.isArray(opponentHoles(MID, "w"))).toBe(true);
  });

  it("accepts any listed answer and tells reasoning from decision", () => {
    const qs = planQuestions({ fen: START, theme: "development" });
    const right = checkPlanAnswers(qs, { undeveloped: "g1" });
    expect(right.results[0].correct).toBe(true);
    const all = (over) => ({ ...Object.fromEntries(qs.filter(q => q.accepted).map(q => [q.id, q.accepted[0]])), ...over });
    expect(checkPlanAnswers(qs, all({})).reasoningCorrect).toBe(true);
    const wrong = checkPlanAnswers(qs, all({ undeveloped: "e2" }));
    expect(wrong.reasoningCorrect).toBe(false);
    // A blank question shows nothing: the reading is unknown, not wrong.
    const blank = checkPlanAnswers(qs, { undeveloped: "g1" });
    if (qs.filter(q => q.accepted).length > 1) expect(blank).toMatchObject({ reasoningCorrect: null, unanswered: 1 });
    expect(checkPlanAnswers([{ id: "plan", kind: "text", accepted: null }], {}).reasoningCorrect).toBeNull();
    expect(planGrade("easy", { correct: true, reasoningCorrect: false })).toBe("hard");
    expect(planGrade("easy", { correct: true, reasoningCorrect: true })).toBe("easy");
    expect(planGrade("again", { correct: false, reasoningCorrect: true })).toBe("again");
  });

  it("verifies coach text against facts, board answers and the player's own moves", () => {
    const facts = { playedSan: "g4", bestLine: ["Bg5"], position: { pieces: { white: ["Nf3"], black: ["Nf6"] } },
      checks: [{ id: "weak-square", accepted: ["d5"], given: "f5" }] };
    expect(verifyPlanFeedback("Tu idea con Bg5 y la casilla d5 es buena.", facts).ok).toBe(true);
    expect(verifyPlanFeedback("Mejor era h4.", facts)).toMatchObject({ ok: false, unknown: ["h4"] });
    expect(verifyPlanFeedback("Tu Nh4 era interesante.", facts, ["Nh4"]).ok).toBe(true);
  });
});
