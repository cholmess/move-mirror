import { describe, expect, it } from "vitest";
import { examSpec, pickPuzzles, judgeDefense, defenseFloor, examOutcome, recommendedLevel, graduatedLevel, cooldownUntil, ownMovesOf, puzzleLimitMs } from "./exam.js";

const puzzle = (id, rating, plies, themes = ["fork"]) => ({ id, fen: "x", moves: Array.from({ length: plies + 1 }, () => "e2e4"), rating, themes });

describe("level exam rules", () => {
  it("asks for longer lines and longer defences as the level rises", () => {
    expect(examSpec(1200)).toMatchObject({ ownMoves: 2, rating: { target: 1450 }, defense: { moves: 6, margin: 200 } });
    expect(examSpec(1800)).toMatchObject({ ownMoves: 3, defense: { moves: 10, margin: 100 } });
    expect(examSpec(2000).ownMoves).toBe(4);
    expect(() => examSpec(1750)).toThrow("invalid_level");
  });

  it("counts the player's own moves and gives each a minute", () => {
    expect(ownMovesOf(puzzle("a", 1500, 5))).toBe(3);
    expect(puzzleLimitMs(puzzle("a", 1500, 5))).toBe((45 + 180) * 1000);
  });

  it("picks long puzzles in the window, varied, and relaxes only when it must", () => {
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => puzzle(`f${i}`, 2100, 5, ["fork"])),
      ...Array.from({ length: 6 }, (_, i) => puzzle(`m${i}`, 2100, 5, ["mateIn3"])),
      ...Array.from({ length: 6 }, (_, i) => puzzle(`s${i}`, 2100, 3, ["skewer"])),
    ];
    const spec = examSpec(1800);
    const { picked, relaxed } = pickPuzzles(rows, { count: 4, rating: spec.rating, ownMoves: 3, seed: 3 });
    expect(picked).toHaveLength(4);
    expect(relaxed).toBe(false);
    expect(picked.filter((p) => p.themes[0] === "fork")).toHaveLength(2);
    const more = pickPuzzles(rows, { count: 14, rating: spec.rating, ownMoves: 3, seed: 3 });
    expect(more.picked).toHaveLength(14);
    expect(more.relaxed).toBe(true);
  });

  it("wants a holdable defence with one good move", () => {
    expect(judgeDefense([{ score: -80 }, { score: -400 }])).toEqual({ ok: true, onlyMove: true });
    expect(judgeDefense([{ score: -80 }, { score: -100 }])).toEqual({ ok: true, onlyMove: false });
    expect(judgeDefense([{ score: -500 }])).toEqual({ ok: false, onlyMove: false });
    expect(defenseFloor(-80, 150)).toBe(-230);
    expect(defenseFloor(60, 150)).toBe(-150);
  });

  it("passes with one tactic missed, fails with two or any other miss", () => {
    const spec = { tacticFailsAllowed: 1 };
    const items = (t, e, d) => [...t.map((r) => ({ kind: "tactic", result: r })), { kind: "endgame", result: e }, { kind: "defense", result: d }];
    expect(examOutcome(items(["passed", "failed"], "passed", "passed"), spec)).toBe("passed");
    expect(examOutcome(items(["failed", "failed"], null, null), spec)).toBe("failed");
    expect(examOutcome(items(["passed", "passed"], "failed", null), spec)).toBe("failed");
    expect(examOutcome(items(["passed", null], null, null), spec)).toBe(null);
  });

  it("recommends the next level up, remembers passes and cools a failed level down", () => {
    const now = Date.parse("2026-12-11T10:00:00Z");
    const sessions = [
      { level: 1600, outcome: "passed", finishedAt: "2026-12-01T10:00:00Z" },
      { level: 1800, outcome: "failed", finishedAt: "2026-12-10T10:00:00Z" },
    ];
    expect(graduatedLevel(sessions)).toBe(1600);
    expect(recommendedLevel(1550, sessions)).toBe(1800);
    expect(recommendedLevel(null, [])).toBe(1200);
    expect(cooldownUntil(sessions, 1800, now)).toBe("2026-12-13T10:00:00.000Z");
    expect(cooldownUntil(sessions, 1600, now)).toBe(null);
  });
});
