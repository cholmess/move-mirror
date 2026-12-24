import { describe, expect, it } from "vitest";
import { trainingFormat, formatBand, isEndgamePuzzle } from "./format.js";
import { buildDailySession } from "../daily/session.js";

describe("training format by level", () => {
  it("picks the band from the level, with the club band when the level is unknown", () => {
    expect(formatBand(1150).id).toBe("base");
    expect(formatBand(1399).id).toBe("base");
    expect(formatBand(1400).id).toBe("club");
    expect(formatBand(1750).id).toBe("advanced");
    expect(formatBand(2200).id).toBe("expert");
    expect(formatBand(null).id).toBe("club");
    expect(trainingFormat(null)).toMatchObject({ band: "club", level: null, levelSource: null });
    expect(trainingFormat(1820, "typed")).toMatchObject({ band: "advanced", level: 1820, levelSource: "typed" });
  });

  it("shifts the week from quick tactics to long calculation, plans and endgames as the level rises", () => {
    const [base, club, advanced, expert] = [1200, 1500, 1800, 2100].map((l) => trainingFormat(l));
    expect(base.shares.quick).toBeGreaterThan(50);
    expect(base.shares.quick).toBeGreaterThan(club.shares.quick);
    expect(club.shares.quick).toBeGreaterThan(advanced.shares.quick);
    expect(advanced.shares.quick).toBeGreaterThanOrEqual(expert.shares.quick);
    expect(expert.shares.calc).toBeGreaterThan(base.shares.calc);
    expect(expert.daily.endgameShare).toBeGreaterThan(base.daily.endgameShare);
    expect(expert.calcPerWeek).toBeGreaterThan(base.calcPerWeek);
    for (const f of [base, club, advanced, expert]) expect(f.shares.quick + f.shares.plans + f.shares.calc).toBe(100);
  });

  it("never makes quick tactics the whole week, even at the lowest band", () => {
    const base = trainingFormat(900);
    expect(base.daily.maxNewStrategy).toBeGreaterThanOrEqual(1);
    expect(base.calcPerWeek).toBeGreaterThanOrEqual(1);
    expect(base.shares.quick).toBeLessThan(70);
  });

  it("gives stronger players more time on the quick cards and long calculation first", () => {
    expect(trainingFormat(1300).limitMs.refutation).toBe(30_000);
    expect(trainingFormat(2100).limitMs.refutation).toBeGreaterThan(30_000);
    expect(trainingFormat(2100).limitMs["find-move"]).toBeGreaterThan(45_000);
    expect(trainingFormat(1300).calcFirst).toBe(false);
    expect(trainingFormat(1800).calcFirst).toBe(true);
  });
});

describe("daily session with a level's format", () => {
  const puzzle = (i, themes, rating = 1600) => ({ id: `p${i}`, source: "puzzle", kind: i % 3 ? "refutation" : "find-move", patternId: "piece-loss", themes, rating });
  const puzzles = [
    ...Array.from({ length: 30 }, (_, i) => puzzle(i, ["fork", "middlegame"])),
    ...Array.from({ length: 10 }, (_, i) => puzzle(100 + i, ["endgame", "rookEndgame"])),
  ];
  const plans = Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, fen: `s${i}`, source: "own", kind: "find-plan", strategyTheme: "plan", patternId: null }));

  it("reserves a share of the new puzzles for endgames", () => {
    const f = trainingFormat(2100);
    const s = buildDailySession({ cards: [], puzzles, rating: 2350, seed: "x", options: f.daily });
    expect(s.newPuzzles).toBe(f.daily.maxNewPuzzles);
    expect(s.newEndgames).toBe(Math.round(f.daily.maxNewPuzzles * f.daily.endgameShare));
    expect(s.cardIds.filter((id) => id.startsWith("p1") && id.length === 4).length).toBe(s.newEndgames);
  });

  it("does not fill the slots of missing plan cards with more quick tactics", () => {
    const f = trainingFormat(2100);
    const withPlans = buildDailySession({ cards: plans, puzzles, rating: 2350, seed: "x", options: f.daily });
    const without = buildDailySession({ cards: [], puzzles, rating: 2350, seed: "x", options: f.daily });
    expect(withPlans.cardIds.length).toBe(f.daily.maxNewStrategy + f.daily.maxNewPuzzles);
    expect(withPlans.newStrategy).toBe(f.daily.maxNewStrategy);
    expect(without.cardIds.length).toBeLessThanOrEqual(f.daily.quickCards);
  });

  it("gives a lower-rated player a longer quick block than a strong one", () => {
    const low = buildDailySession({ cards: plans, puzzles, rating: 1450, seed: "x", options: trainingFormat(1200).daily });
    const high = buildDailySession({ cards: plans, puzzles, rating: 2350, seed: "x", options: trainingFormat(2100).daily });
    expect(low.newPuzzles).toBeGreaterThan(high.newPuzzles);
    expect(low.newStrategy).toBeLessThan(high.newStrategy);
  });

  it("recognises endgame puzzles by their themes", () => {
    expect(isEndgamePuzzle({ themes: ["pawnEndgame"] })).toBe(true);
    expect(isEndgamePuzzle({ themes: ["fork"] })).toBe(false);
  });
});
