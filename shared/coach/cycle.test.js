import { describe, expect, it } from "vitest";
import { createCycle, cycleNow, monthlyReview, applyReview, calcRate, weakestCheck, cyclePhases, CYCLE_RULES } from "./cycle.js";
import { trainingFormat } from "./format.js";

const DAY = 86_400_000;
const START = Date.parse("2026-09-01T12:00:00Z");

/** `n` games of 30 decisions each from `from`, one every `step` days, with `errorsPerGame` focus errors. */
function games(prefix, from, n, errorsPerGame, step = 3, patternId = "piece-loss") {
  const gs = []; const rows = [];
  for (let i = 0; i < n; i++) {
    const id = `${prefix}${i}`;
    gs.push({ id, startedAt: new Date(from + i * step * DAY).toISOString(), rating: 1500 + i });
    for (let d = 0; d < 30; d++) rows.push({ gameId: id, patternId: d < errorsPerGame ? patternId : null });
  }
  return { gs, rows };
}
const answers = (from, days) => Array.from({ length: days }, (_, i) => ({ kind: "answer", at: new Date(from + i * DAY + 3_600_000).toISOString(), correct: true }));
const calcSession = (at, ok) => ({ startedAt: at, finishedAt: at, positions: [0, 1, 2].map(() => ({ submittedAt: at,
  result: { grade: { checks: { candidates: { ok: true }, defence: { ok }, evaluation: { ok: true }, decision: { ok: true } } } } })) });

describe("study cycle", () => {
  const before = games("b", START - 50 * DAY, 15, 2); // 450 decisions, 30 errors → 6.7 per 100
  const fmt = trainingFormat(1500);

  it("starts with objectives measured from the eight weeks before it", () => {
    const cycle = createCycle({ id: "c1", weeks: 12, patternId: "piece-loss", themeId: "plan", format: fmt, rows: before.rows, games: before.gs, now: START });
    expect(cycle.blocks.map((b) => b.phase)).toEqual(["foundation", "consolidate", "transfer"]);
    expect(cycle.baseline.tactical).toMatchObject({ patternId: "piece-loss", decisions: 450, errors: 30, per100: 6.7 });
    expect(cycle.objectives.tactical.target).toBe(4.7);
    expect(cycle.objectives.calc.sessions).toBe(fmt.calcPerWeek * 12);
    expect(cyclePhases(8)).toEqual(["foundation", "transfer"]);
  });

  it("counts the week inside the block and asks for the review once the block is over", () => {
    const cycle = createCycle({ id: "c1", weeks: 8, patternId: "piece-loss", format: fmt, now: START });
    expect(cycleNow(cycle, START + 2 * DAY)).toMatchObject({ week: 1, weeks: 8, blockIndex: 0, phase: "foundation", reviewDue: false, patternId: "piece-loss" });
    expect(cycleNow(cycle, START + 22 * DAY)).toMatchObject({ week: 4, reviewDue: false });
    expect(cycleNow(cycle, START + 29 * DAY)).toMatchObject({ week: 4, reviewDue: true, blockIndex: 0 });
  });

  it("moves to the next focus when the target is reached, and the late review shifts the next block", () => {
    const cycle = createCycle({ id: "c1", weeks: 12, patternId: "piece-loss", themeId: "plan", format: fmt, rows: before.rows, games: before.gs, now: START });
    const during = games("d", START + DAY, 9, 1); // 1 per game → 3.3 per 100, under the 4.7 target
    const rows = [...before.rows, ...during.rows]; const gs = [...before.gs, ...during.gs];
    const now = START + 35 * DAY;
    const log = answers(Date.parse(cycle.startedAt), 26);
    const review = monthlyReview({ cycle, blockIndex: 0, rows, games: gs, log, calcPerWeek: 2, next: { patternIds: ["piece-loss", "hanging-piece"], themeIds: ["plan"] }, now });
    expect(review.tactical.verdict).toBe("achieved");
    expect(review.changes).toContainEqual({ kind: "focus_next", from: "piece-loss", to: "hanging-piece" });
    expect(review.improved).toContain("tactical");
    expect(review.nextBlock.patternId).toBe("hanging-piece");
    const next = applyReview(cycle, review, { now });
    expect(next.blocks[1]).toMatchObject({ patternId: "hanging-piece", themeId: "plan" });
    expect(Date.parse(next.blocks[1].startsAt)).toBeGreaterThanOrEqual(now - 1);
    expect(cycleNow(next, now + DAY)).toMatchObject({ blockIndex: 1, week: 5, patternId: "hanging-piece", reviewDue: false });
  });

  it("keeps the focus and changes the method when the plan was done but the mistake did not go down", () => {
    const cycle = createCycle({ id: "c1", weeks: 12, patternId: "piece-loss", format: fmt, rows: before.rows, games: before.gs, now: START });
    const during = games("d", START + DAY, 9, 2);
    const log = answers(Date.parse(cycle.startedAt), 25);
    const calc = [calcSession(new Date(START + 3 * DAY).toISOString(), false), calcSession(new Date(START + 10 * DAY).toISOString(), false)];
    const review = monthlyReview({ cycle, blockIndex: 0, rows: [...before.rows, ...during.rows], games: [...before.gs, ...during.gs], log, calcSessions: calc, calcPerWeek: 2, next: { patternIds: [], themeIds: [] }, now: START + 29 * DAY });
    expect(review.tactical.verdict).toBe("same");
    expect(review.changes).toContainEqual({ kind: "calc_more", patternId: "piece-loss", perWeek: 3 });
    expect(review.changes).toContainEqual({ kind: "calc_habit", check: "defence" });
    expect(review.nextBlock).toMatchObject({ patternId: "piece-loss", calcBonus: 1 });
  });

  it("does not blame the plan when it was not done: keeps the focus and asks for fewer days", () => {
    const cycle = createCycle({ id: "c1", weeks: 8, patternId: "piece-loss", format: fmt, rows: before.rows, games: before.gs, now: START });
    const during = games("d", START + DAY, 9, 2);
    const review = monthlyReview({ cycle, blockIndex: 0, rows: [...before.rows, ...during.rows], games: [...before.gs, ...during.gs], log: answers(Date.parse(cycle.startedAt), 6), calcPerWeek: 2, now: START + 29 * DAY });
    expect(review.changes.map((c) => c.kind)).toEqual(expect.arrayContaining(["focus_keep_volume", "days_down"]));
    expect(review.nextBlock.trainingDays).toBe(4);
    expect(review.notYet).toContain("habit");
  });

  it("says there is not enough data instead of guessing, and keeping the plan ignores the proposal", () => {
    const cycle = createCycle({ id: "c1", weeks: 8, patternId: "piece-loss", format: fmt, now: START });
    const review = monthlyReview({ cycle, blockIndex: 0, rows: [], games: [], log: [], calcPerWeek: 2, now: START + 29 * DAY });
    expect(review.tactical.verdict).toBe("not_enough");
    expect(review.changes[0]).toMatchObject({ kind: "focus_keep_data" });
    const kept = applyReview(cycle, { ...review, nextBlock: { ...review.nextBlock, trainingDays: 3 } }, { apply: false, now: START + 29 * DAY });
    expect(kept.blocks[1].trainingDays).toBe(CYCLE_RULES.trainingDays);
    const last = applyReview(kept, { ...monthlyReview({ cycle: kept, blockIndex: 1, now: START + 60 * DAY }) }, { now: START + 60 * DAY });
    expect(last.finishedAt).toBeTruthy();
    expect(cycleNow(last, START + 61 * DAY)).toBeNull();
  });

  it("finds the weakest calculation check only with enough positions", () => {
    const at = new Date(START).toISOString();
    expect(weakestCheck(calcRate({ sessions: [calcSession(at, false)] }))).toBe("defence");
    expect(weakestCheck(calcRate({ sessions: [calcSession(at, true)] }))).toBeNull();
    expect(calcRate({ sessions: [] }).sessions).toBe(0);
  });
});
