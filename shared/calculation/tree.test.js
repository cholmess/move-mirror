import { describe, expect, it } from "vitest";
import { parseLine, gradeTree, evalBucket, pickOwnPositions, pickPuzzlePositions, engineTree, verifyCalcFeedback, treeShape } from "./tree.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// White to move: Nxe5 wins a pawn; after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4?
const ITALIAN = "r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";

describe("parseLine", () => {
  it("reads English SAN with move numbers", () => {
    const r = parseLine(START, "1. e4 e5 2. Nf3 Nc6");
    expect(r.error).toBeNull();
    expect(r.san).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    expect(r.uci).toEqual(["e2e4", "e7e5", "g1f3", "b8c6"]);
  });
  it("reads Spanish piece letters, including R for the king", () => {
    const r = parseLine(ITALIAN, "Cxe5 Dg5 Axf7+ Re7");
    expect(r.error).toBeNull();
    expect(r.san).toEqual(["Nxe5", "Qg5", "Bxf7+", "Ke7"]);
  });
  it("accepts a capture written without x and castling with zeros", () => {
    expect(parseLine(ITALIAN, "Ce5").san).toEqual(["Nxe5"]);
    expect(parseLine(ITALIAN, "0-0").san).toEqual(["O-O"]);
  });
  it("stops at the first illegal move and says where", () => {
    const r = parseLine(START, "e4 e5 Qh8");
    expect(r.san).toEqual(["e4", "e5"]);
    expect(r.error).toEqual({ index: 2, token: "Qh8", reason: "illegal" });
  });
  it("flags an empty line", () => {
    expect(parseLine(START, "  ").error.reason).toBe("empty");
  });
});

describe("evalBucket", () => {
  it("maps engine scores to the five verdicts", () => {
    expect(evalBucket(350)).toBe("winning");
    expect(evalBucket(100)).toBe("better");
    expect(evalBucket(0)).toBe("equal");
    expect(evalBucket(-150)).toBe("worse");
    expect(evalBucket(-99_990)).toBe("losing");
  });
});

describe("gradeTree", () => {
  const nxe5 = parseLine(ITALIAN, "Nxe5 Qg5 Bxf7+ Ke7");
  const nxe5b = parseLine(ITALIAN, "Nxe5 Nxc2+");
  const castle = parseLine(ITALIAN, "O-O Nxf3+ Qxf3");
  const engine = {
    root: [
      { uci: "f3d4", pv: ["f3d4", "e5d4", "c2c3"], score: 60 },
      { uci: "f3e5", pv: ["f3e5", "d8g5", "e5f7"], score: 20 },
      { uci: "e1g1", pv: ["e1g1", "d4f3"], score: 0 },
    ],
    after: {
      f3e5: { replyPv: ["d8g5", "e5f7", "g5g2"], score: 20 },
      e1g1: { replyPv: ["d4f3", "d1f3"], score: 0 },
    },
    lineEnds: [-300, 50, 0],
  };

  it("grades candidates, defence, evaluation and decision apart", () => {
    const lines = [{ ...nxe5, eval: "winning" }, { ...nxe5b, eval: "better" }, { ...castle, eval: "equal" }];
    const g = gradeTree({ fen: ITALIAN, lines, chosenUci: "f3e5", engine });
    expect(g.candidates.map((c) => [c.san, c.verdict])).toEqual([["Nxe5", "good"], ["O-O", "good"]]);
    expect(g.checks.candidates.ok).toBe(true);
    // The engine's reply to Nxe5 is Qg5, and the player looked at it.
    expect(g.checks.defence).toMatchObject({ ok: true, replySan: "Qg5", depth: 2 });
    // Main line (the longest one of Nxe5) ends -3 for the player, who wrote "winning": an optimistic misjudgement.
    expect(g.checks.evaluation).toMatchObject({ ok: false, main: 0, optimistic: [0] });
    expect(g.checks.decision).toMatchObject({ ok: true, verdict: "good" });
    expect(g.score).toEqual({ ok: 3, of: 4 });
    expect(g.workingMoves).toEqual(["Nxd4", "Nxe5", "O-O"]);
  });

  it("says when the strongest defence was not looked at", () => {
    const g = gradeTree({ fen: ITALIAN, lines: [{ ...nxe5b, eval: "better" }], chosenUci: "f3e5", engine: { ...engine, lineEnds: [50] } });
    expect(g.checks.defence.ok).toBe(false);
    expect(g.checks.evaluation.ok).toBe(true);
  });

  it("accepts any reply as good as the strongest one and follows its line", () => {
    const lines = [{ uci: ["f3e5", "d8e7", "e5f3"], san: ["Nxe5", "Qe7", "Nf3"], eval: "equal" }];
    const replies = [{ uci: "d8g5", pv: ["d8g5"], score: 0 }, { uci: "d8e7", pv: ["d8e7", "e5f3"], score: -30 }, { uci: "d7d6", pv: ["d7d6"], score: -31 }];
    const grade = (r) => gradeTree({ fen: ITALIAN, lines, chosenUci: "f3e5", engine: { ...engine, replies: r, lineEnds: [0] } }).checks.defence;
    expect(grade(replies)).toMatchObject({ ok: true, replySan: "Qg5", seenSan: ["Qe7"], equalSan: ["Qe7"], depth: 3 });
    expect(grade([replies[0], { ...replies[1], score: -31 }])).toMatchObject({ ok: false, equalSan: [] });
  });

  it("groups lines by first move", () => {
    expect(treeShape([nxe5, nxe5b, castle]).byCandidate).toEqual({ f3e5: [0, 1], e1g1: [2] });
  });

  it("shows the engine tree in SAN", () => {
    expect(engineTree(ITALIAN, engine)[0]).toEqual({ san: ["Nxd4", "exd4", "c3"], verdict: "best", eval: "equal" });
  });
});

describe("position picking", () => {
  const row = (id, extra) => ({ gameId: id, fen: `fen-${id}`, moveUci: "e2e4", patternId: "piece-loss", loss: 300, referencePv: ["a", "b", "c"], ...extra });
  it("keeps costly mistakes with a real line, one per game, focus pattern first", () => {
    const rows = [row("g1"), row("g1", { fen: "fen-g1b", loss: 900 }), row("g2", { loss: 100 }), row("g3", { referencePv: ["a"] }),
      row("g4", { patternId: "missed-mate", loss: null }), row("g5", { patternId: "forcing-reply", loss: 200 }), row("g6", { unclear: "still_winning" })];
    const picked = pickOwnPositions(rows, { focusPattern: "forcing-reply" });
    expect(picked.map((r) => r.fen)).toEqual(["fen-g5", "fen-g1b", "fen-g4"]);
  });
  it("skips positions already used", () => {
    expect(pickOwnPositions([row("g1")], { used: new Set(["fen-g1"]) })).toEqual([]);
  });
  it("picks long puzzles near and above the target", () => {
    const p = (id, rating, n) => ({ id, rating, moves: Array(n).fill("e2e4"), fen: START });
    const picked = pickPuzzlePositions([p("a", 1600, 6), p("b", 1600, 4), p("c", 2100, 8), p("d", 1700, 8)], { target: 1500 });
    expect(picked.map((x) => x.id).sort()).toEqual(["a", "d"]);
  });
});

describe("verifyCalcFeedback", () => {
  it("accepts moves from the lines and squares where pieces stand, rejects others", () => {
    const facts = { position: { pieces: { white: ["Nf3"], black: ["Qd8"] } }, engine_lines: [{ moves: ["Nxd4", "exd4"] }], player_lines: [{ moves: ["Nxe5"] }], chosen: "Nxe5", strongest_reply: "Qg5" };
    expect(verifyCalcFeedback("Tu Nxe5 permite Qg5; mejor Nxd4 y el caballo de f3 queda activo.", facts).ok).toBe(true);
    expect(verifyCalcFeedback("Juega Bb5.", facts)).toMatchObject({ ok: false, unknown: ["Bb5"] });
  });
});
