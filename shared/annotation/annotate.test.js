import { describe, expect, it } from "vitest";
import { evalCheck, moveQuality, symbolCheck, marksFor, verifyAnnotationFeedback } from "./annotate.js";

describe("annotation checks", () => {
  it("grades move signs against the cost of the move", () => {
    expect(moveQuality(10)).toBe("good");
    expect(moveQuality(60)).toBe("inaccuracy");
    expect(moveQuality(150)).toBe("mistake");
    expect(moveQuality(900)).toBe("blunder");
    expect(symbolCheck("?", "blunder")).toBe(true);
    expect(symbolCheck("!", "blunder")).toBe(false);
    expect(symbolCheck("?!", "inaccuracy")).toBe(true);
    expect(symbolCheck("??", "inaccuracy")).toBe(false);
    expect(symbolCheck("?", "good")).toBe(false);
    expect(symbolCheck(null, "good")).toBeNull();
  });
  it("accepts an evaluation one step away and names the direction of a bigger miss", () => {
    expect(evalCheck("better", "equal")).toMatchObject({ ok: true });
    expect(evalCheck("winning", "equal")).toMatchObject({ ok: false, direction: "optimistic" });
    expect(evalCheck("losing", "equal")).toMatchObject({ ok: false, direction: "pessimistic" });
    expect(evalCheck(null, "equal").ok).toBeNull();
  });
  it("finds a critical moment on the move or the two plies before it", () => {
    const marks = [{ ply: 8 }, { ply: 11 }];
    expect(marksFor(10, marks)).toEqual([{ ply: 8 }]);
    expect(marksFor(11, marks)).toEqual([{ ply: 11 }]);
    expect(marksFor(14, marks)).toEqual([]);
  });
  it("lets the coach name only moves from the facts", () => {
    const facts = { marked: [{ played: "Nf6", engine_best_line: ["g6", "Qf3"] }], missed: [], claims: [] };
    expect(verifyAnnotationFeedback("Con g6 aguantabas; Nf6 fue el error.", facts).ok).toBe(true);
    expect(verifyAnnotationFeedback("Mejor era Bb5.", facts)).toMatchObject({ ok: false, reason: "unverified_move" });
  });
});
