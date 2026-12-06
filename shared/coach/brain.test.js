import { describe, expect, it } from "vitest";
import { buildCoachBrain, pickStrategyTheme, strategyHypothesis } from "./brain.js";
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
