import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { createSeenRegister } from "./seen.mjs";
import { createDefenseRouter } from "../defense/routes.mjs";
import { createCalcService } from "../calculation/service.mjs";
import { planSessionLayout } from "../../shared/patterns/session.js";
import { positionKey, puzzleKey } from "../../shared/positions/seen.js";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const fen = (n) => `4k3/8/8/8/8/8/${"P".repeat(n)}${8 - n || ""}/4K3 w - - 0 1`;
const DATASET = new URL("../../data/defense/defense-lab-v1.json", import.meta.url).pathname;

function memoryStore(initial = {}) {
  let state = initial;
  return { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
}

describe("register of positions seen", () => {
  const store = () => memoryStore({
    cards: {
      a: { source: "own", fen: fen(1), state: { lastReviewedAt: daysAgo(1) } },
      b: { source: "own", fen: fen(2) },
      c: { source: "puzzle", puzzleId: "dly", fen: fen(3), state: { lastReviewedAt: daysAgo(2) } },
    },
    calc: { sessions: [{ positions: [{ fen: fen(4), submittedAt: daysAgo(3) }, { fen: fen(5), openedAt: null, submittedAt: null }, { fen: fen(5), puzzleId: "clc", openedAt: daysAgo(3) }] }] },
    exam: { sessions: [{ items: [{ puzzleId: "exm", servedAt: daysAgo(4) }, { puzzleId: "not-served", servedAt: null }] }] },
  });

  it("gathers what each mode served, only within two weeks", () => {
    const seen = createSeenRegister({ store: store(), now: () => NOW,
      patternExposures: () => [{ positionKey: positionKey(fen(6)), at: daysAgo(5) }, { positionKey: positionKey(fen(7)), at: daysAgo(15) }],
      sparringSessions: () => [{ mode: "targeted_position", startingFen: fen(8), createdAt: daysAgo(6) }, { mode: "full_game", startingFen: fen(0), createdAt: daysAgo(1) }] });
    expect([...seen.recent().keys()].sort()).toEqual([fen(1), fen(4), fen(6), fen(8)].map(positionKey).concat(["dly", "clc", "exm"].map(puzzleKey)).sort());
    expect(seen.recent({ except: ["daily"] }).has(positionKey(fen(1)))).toBe(false);
  });

  it("keeps marks from modes without their own history, and lets them expire", () => {
    let clock = NOW; const seen = createSeenRegister({ store: memoryStore(), now: () => clock });
    seen.mark(fen(1).replace("0 1", "3 20"));
    expect(seen.recent().has(positionKey(fen(1)))).toBe(true);
    clock += 15 * 86_400_000;
    expect(seen.recent().size).toBe(0);
  });
});

describe("defense positions", () => {
  async function next(router, attempts = []) {
    const out = {}; const payload = Buffer.from(JSON.stringify({ attempts, sessionExerciseIds: [] }));
    await router({ url: "/api/defense/next", method: "POST", async *[Symbol.asyncIterator]() { yield payload; } },
      { writeHead: (status) => { out.status = status; }, end: (text) => { out.body = JSON.parse(text); } });
    return out.body.exercise;
  }

  it("rotates through the whole set when each one was played in sparring, then takes the oldest", async () => {
    const sessions = []; let clock = Date.now() - 3_600_000;
    const seen = createSeenRegister({ store: memoryStore(), sparringSessions: () => sessions });
    const router = createDefenseRouter({ datasetFile: DATASET, evaluate: null, seen });
    const total = JSON.parse(fs.readFileSync(DATASET, "utf8")).exercises.length;
    const ids = [];
    for (let i = 0; i < total + 1; i++) {
      const ex = await next(router); ids.push(ex.exerciseId);
      sessions.push({ mode: "targeted_position", startingFen: ex.fen, createdAt: new Date(clock += 1000).toISOString() });
    }
    expect(new Set(ids.slice(0, total)).size).toBe(total);
    expect(ids[total]).toBe(ids[0]);
  });

  it("does not repeat a missed one the same day, from the browser's own attempts", async () => {
    const router = createDefenseRouter({ datasetFile: DATASET, evaluate: null });
    const first = await next(router);
    const again = await next(router, [{ exerciseId: first.exerciseId, evaluationStatus: "incorrect", confirmedAt: new Date().toISOString() }]);
    expect(again.exerciseId).not.toBe(first.exerciseId);
  });
});

describe("own mistakes in the other modes", () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ exerciseId: `e${n}`, gameId: `g${n}`, fen: fen(n), moveUci: "e1d1", patternId: "piece-loss", loss: 1000 - n * 100, referencePv: ["a", "b", "c", "d", "e"] }));
  const calc = (recent) => createCalcService({ store: memoryStore(), patterns: { decisionRows: () => rows }, analyse: async () => ({ lines: [] }), recentPositions: () => new Map(recent.map((n) => [positionKey(fen(n)), NOW])) })
    .start().positions.map((p) => p.fen);

  it("Cálculo serio skips recent ones, and repeats only to fill the session", () => {
    expect(calc([1, 2])).toEqual([fen(3), fen(4), fen(5)]);
    expect(calc([1, 2, 3, 4])).toEqual([fen(5), fen(1), fen(2)]);
  });

  it("pattern practice leaves recent ones for last", () => {
    const layout = planSessionLayout(rows, [], new Set([positionKey(fen(1))]));
    expect(layout.guided.map((r) => r.exerciseId)).not.toContain("e1");
  });
});
