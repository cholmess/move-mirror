import { describe, expect, it } from "vitest";
import { buildCoachBrain, pickStrategyTheme, strategyEvidence, strategyHypothesis } from "./brain.js";
import { buildWeeklyPlan } from "../daily/plan.js";

const answer = (theme, correct, reasoningCorrect) => ({ kind: "answer", strategyTheme: theme, correct, reasoningCorrect, at: "2026-12-01T10:00:00Z" });
const summary = {
  patterns: [
    { id: "piece-loss", status: "recurrent", errors: 12, games: 8, hypothesis: { category: "reply_search", statement: "No miras la respuesta del rival.", status: "tentative", confidence: "low" } },
    { id: "closed-center", status: "recurrent", errors: 20, games: 9, hypothesis: null },
    { id: "back-rank", status: "no_evidence", errors: 0, games: 0, hypothesis: null },
  ],
  curriculum: [
    { patternId: "piece-loss", slot: "primary", action: "diagnose", reasonKey: "holdout_required" },
    { patternId: "closed-center", slot: "support", action: "diagnose", reasonKey: "hypothesis_required" },
  ],
};

describe("coach brain", () => {
  it("takes the tactical focus from the curriculum and weights its slots", () => {
    const brain = buildCoachBrain({ patternSummary: summary });
    expect(brain.preferredFocus).toBe("piece-loss");
    expect(brain.tactical.primary).toMatchObject({ action: "diagnose", hypothesis: { category: "reply_search" } });
    expect(brain.weights["piece-loss"]).toBe(39);
    expect(brain.weights["closed-center"]).toBe(42);
    expect(brain.weights["back-rank"]).toBeUndefined();
  });

  it("treats a strategic theme as a hypothesis the find-plan answers confirm or contradict", () => {
    const theme = { id: "piece-activity", errors: 5 };
    expect(strategyHypothesis(theme, [answer("piece-activity", true, false)]).status).toBe("candidate");
    const misread = [1, 2, 3, 4].map(() => answer("piece-activity", true, false));
    expect(strategyHypothesis(theme, misread)).toMatchObject({ status: "supported", evidence: { readings: 4, readingsCorrect: 0 } });
    const fine = [1, 2, 3, 4].map(() => answer("piece-activity", true, true));
    expect(strategyHypothesis(theme, fine).status).toBe("contradicted");
    const mixed = [answer("piece-activity", false, true), answer("piece-activity", true, false), answer("piece-activity", true, true), answer("piece-activity", false, true)];
    expect(strategyHypothesis(theme, mixed).status).toBe("tentative");
  });

  it("moves past a contradicted theme and puts a supported one first", () => {
    const h = (themeId, status, gameErrors) => ({ themeId, status, evidence: { gameErrors } });
    expect(pickStrategyTheme([h("piece-activity", "contradicted", 9), h("pawn-structure", "candidate", 3)], "piece-activity")).toBe("pawn-structure");
    expect(pickStrategyTheme([h("plan", "candidate", 9), h("king-safety", "candidate", 3)])).toBe("king-safety");
    expect(pickStrategyTheme([h("king-safety", "candidate", 9), h("pawn-structure", "supported", 3)], "king-safety")).toBe("pawn-structure");
    const brain = buildCoachBrain({ patternSummary: summary, strategySummary: { focus: "piece-activity", themes: [{ id: "piece-activity", errors: 5 }, { id: "pawn-structure", errors: 3 }] },
      log: [1, 2, 3, 4].map(() => answer("piece-activity", true, true)) });
    expect(brain.strategy.themeId).toBe("pawn-structure");
  });

  it("lets the weekly plan follow the brain's pick over the plain error count", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const games = [{ id: "g1", startedAt: "2026-12-01T10:00:00Z" }];
    const rows = [...Array(5)].map(() => ({ gameId: "g1", patternId: "closed-center" })).concat([{ gameId: "g1", patternId: "piece-loss" }]);
    const ids = ["piece-loss", "closed-center"];
    expect(buildWeeklyPlan({ rows, games, patternIds: ids, now }).focus.patternId).toBe("closed-center");
    expect(buildWeeklyPlan({ rows, games, patternIds: ids, preferred: "piece-loss", now }).focus.patternId).toBe("piece-loss");
    expect(buildWeeklyPlan({ rows, games, patternIds: ids, preferred: "piece-loss", locked: { patternId: "closed-center", setAt: "x" }, now }).focus.patternId).toBe("closed-center");
  });
});

describe("evidence integrity for strategic hypotheses", () => {
  const theme = { id: "piece-activity", errors: 5 };
  const a = (cardId, over = {}) => ({ kind: "answer", strategyTheme: "piece-activity", cardId, correct: true, reasoningCorrect: true, planAnswered: true, revealed: false, at: "2026-12-01T10:00:00Z", ...over });

  it("counts four attempts at one position as one observation, the rest as practice", () => {
    const log = [a("p1", { priorReps: 0 }), a("p1", { priorReps: 1 }), a("p1", { priorReps: 2 }), a("p1", { priorReps: 3 })];
    const h = strategyHypothesis(theme, log);
    expect(h.status).toBe("candidate");
    expect(h.evidence).toMatchObject({ positions: 1, practice: { attempts: 3, correct: 3 } });
    // Without priorReps (older logs) the first appearance of a card is its first exposure.
    expect(strategyEvidence(log.map(({ priorReps, ...e }) => e), "piece-activity").observations).toHaveLength(1);
  });

  it("never counts a revealed solution as mastery, and burns that position", () => {
    const log = [a("p1", { revealed: true, correct: false, reasoningCorrect: null }), a("p1", { priorReps: 1 }), a("p2"), a("p3"), a("p4")];
    const h = strategyHypothesis(theme, log);
    expect(h.evidence).toMatchObject({ positions: 3, revealed: 1, practice: { attempts: 1 } });
    expect(h.status).toBe("candidate");
  });

  it("treats blank board questions as unknown, not wrong", () => {
    const log = ["p1", "p2", "p3", "p4"].map((id) => a(id, { planAnswered: false, reasoningCorrect: null }));
    const h = strategyHypothesis(theme, log);
    expect(h.status).toBe("candidate");
    expect(h.evidence).toMatchObject({ positions: 4, readings: 0, unanswered: 4 });
  });

  it("sets a theme aside only on unseen positions, and reopens it with new misses", () => {
    const fine = ["p1", "p2", "p3", "p4"].map((id) => a(id));
    expect(strategyHypothesis(theme, fine).status).toBe("contradicted");
    const later = ["p5", "p6", "p7", "p8", "p9", "p10"].map((id) => a(id, { reasoningCorrect: false, correct: false }));
    const h = strategyHypothesis(theme, [...fine, ...later]);
    expect(h.status).toBe("supported");
    expect(h.evidence).toMatchObject({ positions: 8, totalPositions: 10 });
    expect(h.evidence.stages).toMatchObject({ generalization: "not_measured", transfer: "not_measured" });
  });
});
