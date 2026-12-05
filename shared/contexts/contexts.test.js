import { describe, expect, it } from "vitest";
import { CONTEXT_RULES, clocksFromPgn, clockSeconds, contextsOf, isError, summarizeContexts } from "./contexts.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// White king g1, black king c8: opposite wings.
const OPPOSITE = "2kr3r/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 20";
const SAME = "r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 20";
const KING_CENTER = "r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R3K2R w - - 0 20";

describe("clocks", () => {
  it("reads %clk comments and needs one per ply", () => {
    expect(clockSeconds("0:09:58.5")).toBe(598.5);
    expect(clockSeconds("1:30")).toBe(90);
    const pgn = '1. e4 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:57]} 2. Nf3 {[%clk 0:09:50]} 1-0';
    expect(clocksFromPgn(pgn, 3)).toEqual([598, 597, 590]);
    expect(clocksFromPgn(pgn, 4)).toBeNull();
    expect(clocksFromPgn("1. e4 e5 1-0", 2)).toBeNull();
  });
});

describe("contextsOf", () => {
  it("assigns phase, centre and colour", () => {
    expect(contextsOf({ moveNumber: 5, fen: START, context: { closed: false, endgame: false } }, { color: "white" }))
      .toMatchObject({ phase: "opening", center: "center-open", color: "white" });
    expect(contextsOf({ moveNumber: 40, fen: START, context: { closed: true, endgame: true } }, { color: "black" }))
      .toMatchObject({ phase: "endgame", center: "center-closed", color: "black" });
  });
  it("classifies kings only in the middlegame", () => {
    const at = (fen, moveNumber = 20) => contextsOf({ moveNumber, fen, context: { closed: false, endgame: false } }, { color: "white" }).kings;
    expect(at(OPPOSITE)).toBe("kings-opposite");
    expect(at(SAME)).toBe("kings-same");
    expect(at(KING_CENTER)).toBe("king-center");
    expect(at(OPPOSITE, 8)).toBeUndefined();
  });
  it("uses the clock before the move and the time spent on it", () => {
    // 10+0. White's 2nd own move is ply 3: before = clock after ply 1, after = clock after ply 3.
    const clocks = [598, 597, 100, 590, 97];
    const row = (ply, moveNumber) => ({ ply, moveNumber, fen: START, context: { closed: false, endgame: false } });
    expect(contextsOf(row(1, 1), { color: "white", clocks, initialSec: 600 })).toMatchObject({ clock: "clock-plenty" });
    expect(contextsOf(row(1, 1), { color: "white", clocks, initialSec: 600 }).speed).toBeUndefined();
    const late = contextsOf(row(5, 20), { color: "white", clocks, initialSec: 600 });
    expect(late).toMatchObject({ clock: "clock-low", speed: "move-fast" });
    const thought = contextsOf(row(3, 20), { color: "white", clocks, initialSec: 600 });
    expect(thought).toMatchObject({ clock: "clock-plenty", speed: "move-thought" });
    expect(contextsOf(row(3, 20), { color: "white", clocks: null }).clock).toBeUndefined();
  });
});

describe("summarizeContexts", () => {
  function rows({ phase, n, errors, games = 10, start = 0 }) {
    return Array.from({ length: n }, (_, i) => ({ gameId: `g${(start + i) % games}`, loss: i < errors ? 300 : 10,
      contexts: { phase, color: "white" } }));
  }
  it("flags a context well above the player's own rate and marks small samples", () => {
    const decisions = [...rows({ phase: "middlegame", n: 200, errors: 10 }), ...rows({ phase: "endgame", n: 40, errors: 10 }),
      ...rows({ phase: "opening", n: 10, errors: 5, games: 2 })];
    const result = summarizeContexts(decisions);
    expect(result.baseRate).toBeCloseTo(25 / 250);
    const phase = result.dimensions.find((d) => d.id === "phase");
    const by = Object.fromEntries(phase.contexts.map((c) => [c.id, c]));
    expect(by.endgame).toMatchObject({ isWeak: true, lowSample: false, errors: 10, decisions: 40 });
    expect(by.opening).toMatchObject({ isWeak: false, lowSample: true });
    expect(by.middlegame.isWeak).toBe(false);
    expect(result.weak.map((c) => c.id)).toEqual(["endgame"]);
    expect(by.endgame.errorRows).toHaveLength(10);
  });
  it("counts a missed mate as an error", () => {
    expect(isError({ patternId: "missed-mate", loss: null })).toBe(true);
    expect(isError({ loss: CONTEXT_RULES.lossCp - 1 })).toBe(false);
  });
  it("does not flag anything when every context errs at the usual rate", () => {
    const decisions = [...rows({ phase: "middlegame", n: 100, errors: 10 }), ...rows({ phase: "endgame", n: 100, errors: 10 })];
    expect(summarizeContexts(decisions).weak).toEqual([]);
  });
});
