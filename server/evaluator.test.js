import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EvalCache } from "./cache.js";
import { EvalMetrics } from "./metrics.js";
import { runEvaluation } from "./evaluator.mjs";
import { BUDGET_SHALLOW, BUDGET_DEEP } from "../shared/evaluation/budgets.js";

describe("runEvaluation pipeline", () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-eval-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function mockEngine(shallowCpLoss, deepCpLoss) {
    let shallowCalls = 0;
    let deepCalls = 0;
    return {
      engineVersion: "Mock",
      engineSha256: "mockhash",
      evaluatePair: vi.fn(async (_fen, _uci, budget) => {
        if (budget.id === BUDGET_SHALLOW.id) {
          shallowCalls += 1;
          const cpLoss = shallowCpLoss;
          return mkPair(cpLoss);
        }
        deepCalls += 1;
        return mkPair(deepCpLoss ?? shallowCpLoss);
      }),
      get shallowCalls() {
        return shallowCalls;
      },
      get deepCalls() {
        return deepCalls;
      },
    };
  }

  function mkPair(cpLoss) {
    return {
      best: {
        firstMoveUci: "e2e4",
        score: { cp: 100, mate: null, numeric: 100 },
        pvUci: ["e2e4", "e7e5"],
        nodes: 80_000,
      },
      played: {
        firstMoveUci: "d2d4",
        score: { cp: 100 - cpLoss, mate: null, numeric: 100 - cpLoss },
        pvUci: ["d2d4"],
        nodes: 80_000,
      },
      cpLoss,
      opponentReplyUci: "e7e5",
    };
  }

  it("cache hit avoids second engine evaluation", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m.json"));
    const engine = mockEngine(10);

    const args = {
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      playedUci: "d2d4",
      referenceBestUci: null,
      engine,
      cache,
      metrics,
      signal: undefined,
    };

    await runEvaluation(args);
    await runEvaluation(args);
    expect(engine.evaluatePair).toHaveBeenCalledTimes(1);
  });

  it("confirms a quiet inaccuracy at the deep budget only for strong players", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m-strong.json"));
    const engine = mockEngine(80, 90);
    const args = { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", playedUci: "d2d4", referenceBestUci: null, engine, cache, metrics };

    // Since clear-error-v1 every flagged move is confirmed at the deep budget, for club players too.
    const club = await runEvaluation(args);
    expect(club.evalEscalated).toBe(true);
    expect(club.evalEscalationReason).toBe("flagged_error");
    expect(club.evalFinalBudgetId).toBe(BUDGET_DEEP.id);
    expect(club.evalShallowCpLoss).toBe(80);

    // The strong player's verdict is cached apart, so it is not served the shallow-only result above.
    const strong = await runEvaluation({ ...args, deepStrategic: true });
    expect(strong.evalEscalated).toBe(true);
    expect(strong.evalEscalationReason).toBe("strategic_strong_player");
    expect(strong.evalFinalBudgetId).toBe(BUDGET_DEEP.id);
    expect(strong.cpLoss).toBe(90);
  });

  it("re-analyses every flagged error at the deep budget and lets the deep verdict decide", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m-flag.json"));
    const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    // 300 cp at the shallow budget was outside every confirmation band before; now it is re-analysed, and the
    // deeper search finds it was only 40 cp.
    const engine = mockEngine(300, 40);
    const r = await runEvaluation({ fen, playedUci: "d2d4", referenceBestUci: null, engine, cache, metrics });
    expect(engine.deepCalls).toBe(1);
    expect(r.evalEscalationReason).toBe("flagged_error");
    expect(r.evalShallowCpLoss).toBe(300);
    expect(r.cpLoss).toBe(40);
    expect(r.evalInitialStatus).toBe("incorrect");
    expect(r.status).toBe("verified_acceptable");

    // A small loss stays at the shallow budget.
    const small = mockEngine(20);
    const quiet = await runEvaluation({ fen, playedUci: "g1f3", referenceBestUci: null, engine: small, cache, metrics });
    expect(small.deepCalls).toBe(0);
    expect(quiet.evalEscalated).toBe(false);
  });

  it("serves a slower forced mate cached as incorrect by the old rule as good", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m-mate.json"));
    const args = { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", playedUci: "d2d4", referenceBestUci: null, engine: mockEngine(10), cache, metrics };
    const { cacheKey } = await runEvaluation(args);
    const old = cache.get("final", cacheKey);
    const mate = (n) => ({ score: { cp: null, mate: n, numeric: 100_000 - n } });
    cache.set("final", cacheKey, { ...old, status: "incorrect", best: mate(2), played: mate(3) });
    expect((await runEvaluation(args)).status).toBe("verified_acceptable");
    cache.set("final", cacheKey, { ...old, status: "incorrect", best: mate(2), played: old.played });
    expect((await runEvaluation(args)).status).toBe("incorrect");
  });

  it("49 cp escalates and uses deep for final classification", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m2.json"));
    const engine = mockEngine(49, 48);

    const r = await runEvaluation({
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      playedUci: "d2d4",
      referenceBestUci: null,
      engine,
      cache,
      metrics,
    });

    expect(r.evalEscalated).toBe(true);
    expect(r.evalFinalBudgetId).toBe(BUDGET_DEEP.id);
    expect(r.status).toBe("verified_acceptable");
    expect(engine.evaluatePair).toHaveBeenCalledTimes(2);
  });

  it("final status uses deep layer when escalated", async () => {
    const cache = new EvalCache(dir);
    const metrics = new EvalMetrics(path.join(dir, "m3.json"));
    const engine = mockEngine(51, 130);

    const r = await runEvaluation({
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      playedUci: "d2d4",
      referenceBestUci: null,
      engine,
      cache,
      metrics,
    });

    expect(r.evalEscalated).toBe(true);
    expect(r.status).toBe("incorrect");
  });
});
