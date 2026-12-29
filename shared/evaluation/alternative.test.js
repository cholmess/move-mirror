import { describe, expect, it } from "vitest";
import { asGoodAs, checkAlternative } from "./alternative.js";

const cp = (n) => ({ cp: n, mate: null, numeric: n });
const mate = (n) => ({ cp: null, mate: n, numeric: (n > 0 ? 100_000 : -100_000) - n });
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** Engine stub: scores (side to move) in call order. */
function engine(...scores) {
  const seen = [];
  const analyse = async (fen) => { seen.push(fen); const score = scores.shift(); return { lines: score ? [{ firstMoveUci: "a7a6", score }] : [] }; };
  return { analyse, seen };
}

describe("asGoodAs", () => {
  it("allows half a pawn, and a tenth of a big advantage", () => {
    expect(asGoodAs(cp(200), cp(150))).toBe(true);
    expect(asGoodAs(cp(200), cp(149))).toBe(false);
    expect(asGoodAs(cp(900), cp(815))).toBe(true);
    expect(asGoodAs(cp(900), cp(500))).toBe(false);
  });
  it("accepts a slower mate but not losing it", () => {
    expect(asGoodAs(mate(2), mate(3))).toBe(true);
    expect(asGoodAs(mate(2), cp(1500))).toBe(false);
    expect(asGoodAs(cp(20), mate(-4))).toBe(false);
  });
});

describe("checkAlternative", () => {
  const input = { fen: START, playedUci: "d2d4", line: ["e2e4", "e7e5", "g1f3"] };
  it("reads scores from the solver's side", async () => {
    // Opponent to move after each candidate: -300 for them is +300 for the solver.
    expect(await checkAlternative({ ...input, ...engine(cp(-300), cp(-310), cp(-320)) })).toEqual({ verified: true, accepted: true });
    expect(await checkAlternative({ ...input, ...engine(cp(300), cp(-310)) })).toEqual({ verified: true, accepted: false });
  });
  it("trusts the end of the line when the first search did not see its point", async () => {
    expect(await checkAlternative({ ...input, ...engine(cp(-30), cp(-40), cp(-500)) })).toEqual({ verified: true, accepted: false });
  });
  it("does not ask for a mate only seen at the end of the line", async () => {
    expect(await checkAlternative({ ...input, ...engine(cp(-950), cp(-960), mate(-12)) })).toEqual({ verified: true, accepted: true });
  });
  it("scores a stalemate as a draw without the engine", async () => {
    const e = engine(cp(-900));
    const out = await checkAlternative({ fen: "7k/8/5K2/6Q1/8/8/8/8 w - - 0 1", playedUci: "g5g6", line: ["g5g7"], ...e });
    expect(out).toEqual({ verified: true, accepted: false });
    expect(e.seen).toHaveLength(0);
  });
  it("is unverified without an engine or an answer", async () => {
    expect((await checkAlternative({ ...input, analyse: null })).verified).toBe(false);
    expect((await checkAlternative({ ...input, ...engine() })).verified).toBe(false);
    expect((await checkAlternative({ ...input, analyse: async () => { throw new Error("queue_full"); } })).verified).toBe(false);
  });
});
