import { describe, expect, it } from "vitest";
import { classifyStrategic, kingShelter, pawnWeaknesses, summarizeStrategy, verifyStrategyText } from "./themes.js";
import { Chess } from "chess.js";

const ITALIAN = "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
const MIDDLE = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
const ENDING = "8/5k2/8/3p4/3P4/7P/5K2/8 w - - 0 40";
const row = (fen, moveUci, referenceUci, extra = {}) => ({ gameId: "g1", ply: 27, moveNumber: 14, fen, moveUci, referenceUci, referencePv: [referenceUci], loss: 90, patternId: null, ...extra });

describe("strategic themes", () => {
  it("measures pawn weaknesses and king shelter", () => {
    const start = new Chess();
    expect(pawnWeaknesses(start, "w")).toMatchObject({ isolated: [], doubled: 0, holes: [] });
    const c = new Chess(MIDDLE); expect(kingShelter(c, "w")).toBe(3);
    c.move("g4"); expect(kingShelter(c, "w")).toBe(2);
  });

  it("classifies development, king safety, piece activity, endgame king and plan", () => {
    expect(classifyStrategic(row(ITALIAN, "h2h3", "e1g1", { ply: 8, moveNumber: 4 }))?.theme).toBe("development");
    expect(classifyStrategic(row(ITALIAN, "h2h3", "e1g1", { ply: 4, moveNumber: 3 }))).toBeNull();
    expect(classifyStrategic(row(MIDDLE, "g2g4", "c1g5"))?.theme).toBe("king-safety");
    expect(classifyStrategic(row(MIDDLE, "f3h4", "c1g5"))?.theme).toBe("piece-activity");
    expect(classifyStrategic(row(ENDING, "h3h4", "f2e3"))?.theme).toBe("endgame-king");
    expect(classifyStrategic(row(MIDDLE, "a2a3", "c1g5"))?.theme).toMatch(/plan|pawn-structure|piece-activity/);
  });

  it("ignores tactical decisions, captures and tiny or huge losses", () => {
    expect(classifyStrategic(row(MIDDLE, "g2g4", "c1g5", { patternId: "piece-loss" }))).toBeNull();
    expect(classifyStrategic(row(MIDDLE, "g2g4", "c1g5", { loss: 20 }))).toBeNull();
    expect(classifyStrategic(row(MIDDLE, "g2g4", "c1g5", { loss: 500 }))).toBeNull();
    expect(classifyStrategic(row(MIDDLE, "c4f7", "c1g5"))).toBeNull(); // Bxf7+ is forcing
  });

  it("summarises themes and only picks a focus with enough quiet decisions", () => {
    const quiet = Array.from({ length: 70 }, (_, i) => ({ ...row(MIDDLE, "c1g5", "c1g5"), gameId: `q${i % 7}`, ply: 20 + i, loss: 0 }));
    const errs = Array.from({ length: 4 }, (_, i) => ({ ...row(MIDDLE, "g2g4", "c1g5"), gameId: `g${i}`, ply: 30 + i }));
    const s = summarizeStrategy([...quiet, ...errs]);
    expect(s.enough).toBe(true);
    expect(s.focus).toBe("king-safety");
    expect(s.themes.find(t => t.id === "king-safety")).toMatchObject({ errors: 4, games: 4 });
    expect(summarizeStrategy(errs).focus).toBeNull();
  });

  it("verifies strategic explanations against the facts", () => {
    const facts = { playedSan: "g4", bestSan: "Bg5", bestLine: ["Bg5", "h6"], pawns: { played: { isolated: [] }, best: { isolated: [] } }, newHoles: ["f3"] };
    expect(verifyStrategyText("Bg5 pins the knight; g4 weakened f3 and your king.", facts).ok).toBe(true);
    expect(verifyStrategyText("Better was Nd5.", facts).ok).toBe(false);
  });
});

describe("position facts for strategic explanations", () => {
  it("lists pieces and open files and lets the text name occupied squares only", async () => {
    const { positionFacts } = await import("./themes.js");
    const pos = positionFacts("4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1");
    expect(pos.pieces.white).toEqual(["Pe2", "Ra1", "Ke1"]);
    expect(pos.openFiles).toContain("a");
    expect(pos.halfOpenFor.white).toEqual([]);
    const facts = { playedSan: "Kd2", bestSan: "Ra7", bestLine: ["Ra7"], position: pos };
    expect(verifyStrategyText("The rook on a1 goes to Ra7, behind the e2 pawn.", facts).ok).toBe(true);
    expect(verifyStrategyText("The d5 square is weak.", facts).ok).toBe(false);
  });
});
