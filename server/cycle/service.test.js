import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDailyStore } from "../daily/store.mjs";
import { createDailyService } from "../daily/service.mjs";
import { createExplainService } from "../explain/service.mjs";
import { createCycleService } from "./service.mjs";

const DAY = 86_400_000;
const FIXTURE = path.resolve(new URL("../../fixtures/puzzles/sample.csv", import.meta.url).pathname);
const game = (id, at) => ({ id, archived: false, chess: { result: "0-1", movesUci: Array(20).fill("e2e4") },
  players: { white: { name: "me", rating: 1500 }, black: { name: "them", rating: 1500 }, playerResolution: { playerColor: "white" } },
  metadata: {}, timing: { startedAt: at, timeControl: { initialSeconds: 600, incrementSeconds: 0 } }, provenance: {} });

let root; let clock;
function make() {
  clock = Date.parse("2026-12-07T09:00:00Z");
  const games = Array.from({ length: 12 }, (_, i) => game(`g${i}`, new Date(clock - (i + 1) * 4 * DAY).toISOString()));
  const rows = games.flatMap((g) => Array.from({ length: 30 }, (_, d) => ({ gameId: g.id, patternId: d < 2 ? "piece-loss" : null })));
  const patterns = { decisionRows: () => rows, personalGames: () => games, schedule: () => {},
    summary: () => ({ patterns: [{ id: "piece-loss", status: "recurrent", errors: 24 }, { id: "hanging-piece", status: "recurrent", errors: 5 }],
      curriculum: [{ slot: "primary", patternId: "piece-loss", action: "drill", reasonKey: "most_errors" }], job: { status: "completed" } }) };
  const store = createDailyStore(root);
  const explain = createExplainService({ cacheFile: path.join(root, "explain.json"), enabled: false });
  const daily = createDailyService({ store, patterns, puzzleBankFile: FIXTURE, evaluate: async () => ({}), explain, patternIds: ["piece-loss", "hanging-piece"], now: () => clock });
  return { daily, cycle: createCycleService({ store, patterns, daily, now: () => clock }), store };
}

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "cycle-")); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("study cycle service", () => {
  it("proposes a cycle from the data, starts it and the weekly plan follows its block", () => {
    const { daily, cycle } = make();
    const before = cycle.overview();
    expect(before.current).toBeNull();
    expect(before.proposal.objectives.tactical).toMatchObject({ patternId: "piece-loss" });
    const started = cycle.start({ weeks: 8, goal: "  Llegar a 1600  " });
    expect(started.current).toMatchObject({ weeks: 8, goal: "Llegar a 1600", now: { week: 1, blockIndex: 0, phase: "foundation", reviewDue: false } });
    expect(() => cycle.start({ weeks: 12 })).toThrow("cycle_active");
    const plan = daily.plan();
    expect(plan.focus.patternId).toBe("piece-loss");
    expect(plan.cycle).toMatchObject({ week: 1, weeks: 8 });
    expect(daily.overview().cycle).toMatchObject({ reviewDue: false });
  });

  it("asks for the monthly review after four weeks, and accepting it sets the next block", () => {
    const { daily, cycle } = make();
    cycle.start({ weeks: 8 });
    expect(() => cycle.review()).toThrow("review_not_due");
    clock += 29 * DAY;
    expect(daily.overview().cycle.reviewDue).toBe(true);
    const review = cycle.review();
    expect(review.tactical.verdict).toBe("not_enough");
    expect(review.changes.map((c) => c.kind)).toContain("focus_keep_data");
    const after = cycle.closeReview({ apply: true, note: "Me costó jugar partidas" });
    expect(after.current.now).toMatchObject({ blockIndex: 1, phase: "transfer", reviewDue: false });
    expect(after.current.blocks[0].review).toMatchObject({ applied: true, note: "Me costó jugar partidas" });
    expect(daily.plan().cycle).toMatchObject({ blockIndex: 1, trainingDays: 4 });
    expect(daily.plan().commitments.trainingDays.target).toBe(4);
    clock += 29 * DAY;
    const done = cycle.closeReview({ apply: true });
    expect(done.current).toBeNull();
    expect(done.past[0].blocks).toHaveLength(2);
    expect(done.proposal).toBeTruthy();
  });

  it("can end a cycle early", () => {
    const { cycle } = make();
    cycle.start({});
    const out = cycle.end();
    expect(out.current).toBeNull();
    expect(out.past[0]).toMatchObject({ abandoned: true, weeks: 12 });
  });
});
