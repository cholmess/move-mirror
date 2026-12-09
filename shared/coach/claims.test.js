import { describe, expect, it } from "vitest";
import { buildClaimFacts, citesConcreteReason, claimAssertions, isConcreteFact, moveAttacks, verifyClaims } from "./claims.js";

// 1.e4 e5 2.Qh5 Nc6 3.Bc4, Black to move; Nf6?? allows Qxf7#.
const SCHOLAR = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
// 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5?? Qg5 forks e5 and g2.
const FORK = "r1b1kbnr/pppp1ppp/8/4N1q1/2BnP3/8/PPPP1PPP/RNBQK2R w KQkq - 1 5";
const kinds = (facts) => facts.map((f) => f.kind);

describe("claim facts from the engine lines", () => {
  it("states the refutation, the material, the mate and the king, replayed with chess.js", () => {
    const facts = buildClaimFacts({ fen: SCHOLAR, playedUci: "g8f6", replyUci: ["h5f7"], bestUci: ["g7g6"] });
    expect(kinds(facts)).toEqual(expect.arrayContaining(["refutation", "mate", "king", "material"]));
    expect(facts.find((f) => f.kind === "refutation")).toMatchObject({ id: expect.stringMatching(/^F\d+$/), data: { capture: true, mate: true, pieces: ["pawn"] } });
    expect(facts.find((f) => f.kind === "mate").data.against).toBe(true);
    expect(facts.map((f) => f.id)).toEqual(facts.map((_, i) => `F${i + 1}`));
  });

  it("sees what a move leaves en prise and does not call a capture that can be taken back a material loss", () => {
    // White to move after 4...Qg5: the knight on e5 and the pawn on g2 are attacked.
    const before = buildClaimFacts({ fen: FORK });
    expect(before.filter((f) => f.kind === "threat").map((f) => f.data.square)).toEqual(expect.arrayContaining(["e5", "g2"]));
    // 1.e4 e5 2.Qh5 Nc6: Qxe5+ can be answered by Nxe5, so the material is not settled.
    const fen2 = "rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2";
    const after = buildClaimFacts({ fen: fen2, playedUci: "b8c6", replyUci: ["h5e5"] });
    expect(after.find((f) => f.kind === "refutation").data).toMatchObject({ capture: true, recapturable: true });
    expect(after.some((f) => f.kind === "material" && f.data.line === "played")).toBe(false);
  });

  it("states the engine's concrete lines in SAN as the last fact", () => {
    const facts = buildClaimFacts({ fen: SCHOLAR, playedUci: "g8f6", replyUci: ["h5f7"], bestUci: ["g7g6", "h5f3"] });
    const line = facts.at(-1);
    expect(line.kind).toBe("line");
    expect(line.data).toEqual({ best: ["g6", "Qf3"], played: ["Nf6", "Qxf7#"] });
    expect(line.text).toBe("The engine's best line is g6 Qf3; after the played move the engine continues Nf6 Qxf7#.");
    expect(isConcreteFact(line)).toBe(false);
  });

  it("tells a concrete reason from a fact that only describes the line", () => {
    const facts = buildClaimFacts({ fen: SCHOLAR, playedUci: "g8f6", replyUci: ["h5f7"], bestUci: ["g7g6"] });
    const mate = facts.find((f) => f.kind === "mate"); const line = facts.find((f) => f.kind === "line");
    expect(citesConcreteReason([{ text: "x", fact_ids: [mate.id] }], facts)).toBe(true);
    expect(citesConcreteReason([{ text: "x", fact_ids: [line.id] }], facts)).toBe(false);
    expect(isConcreteFact({ kind: "material", data: { delta: 0 } })).toBe(false);
    expect(isConcreteFact({ kind: "refutation", data: { capture: true, recapturable: true } })).toBe(false);
  });

  it("returns nothing for a position it cannot read", () => {
    expect(buildClaimFacts({ fen: "not a fen" })).toEqual([]);
  });
});

describe("claims must rest on the facts", () => {
  const facts = buildClaimFacts({ fen: SCHOLAR, playedUci: "g8f6", replyUci: ["h5f7"], bestUci: ["g7g6"] });
  const id = (kind) => facts.find((f) => f.kind === kind).id;

  it("finds assertions in Spanish, English and German, and leaves advice alone", () => {
    expect(claimAssertions("Con esa jugada ganas un peón.")).toEqual(["material"]);
    expect(claimAssertions("This loses the queen.")).toEqual(["material"]);
    expect(claimAssertions("Damit verlierst du die Dame.")).toEqual(["material"]);
    expect(claimAssertions("Tu rey queda expuesto.")).toEqual(["king"]);
    expect(claimAssertions("Your king is exposed.")).toEqual(["king"]);
    expect(claimAssertions("Dein König steht ungeschützt.")).toEqual(["king"]);
    expect(claimAssertions("Qxf7# es jaque mate.")).toContain("mate");
    expect(claimAssertions("The bishop threatens to take on f7.")).toEqual(["threat"]);
    expect(claimAssertions("Antes de mover, revisa jaques, capturas y amenazas.")).toEqual([]);
    expect(claimAssertions("Before moving, ask what your opponent wants.")).toEqual([]);
  });

  it("accepts grounded claims and joins them", () => {
    const out = verifyClaims([
      { text: "Nf6 allows Qxf7#, which is mate.", fact_ids: [id("mate")] },
      { text: "Before moving, look at every check your opponent has.", fact_ids: [] },
    ], facts);
    expect(out).toEqual({ ok: true, text: "Nf6 allows Qxf7#, which is mate. Before moving, look at every check your opponent has." });
  });

  it("rejects invented material, the wrong piece, an exposed king without a king fact, and unknown facts", () => {
    expect(verifyClaims([{ text: "Esto gana una pieza.", fact_ids: [] }], facts)).toMatchObject({ ok: false, reason: "unsupported_material" });
    expect(verifyClaims([{ text: "Qxf7# wins the queen.", fact_ids: [id("refutation")] }], facts)).toMatchObject({ ok: false, reason: "unsupported_material" });
    expect(verifyClaims([{ text: "Qxf7# wins a pawn and mates.", fact_ids: [id("refutation")] }], facts)).toMatchObject({ ok: true });
    expect(verifyClaims([{ text: "Your king is exposed.", fact_ids: [id("material")] }], facts)).toMatchObject({ ok: false, reason: "unsupported_king" });
    expect(verifyClaims([{ text: "Your king is exposed.", fact_ids: [id("king")] }], facts)).toMatchObject({ ok: true });
    expect(verifyClaims([{ text: "Nf6 is fine.", fact_ids: ["F99"] }], facts)).toMatchObject({ ok: false, reason: "unknown_fact" });
    expect(verifyClaims([], facts)).toMatchObject({ ok: false, reason: "no_claims" });
    expect(verifyClaims(Array(7).fill({ text: "x", fact_ids: [] }), facts)).toMatchObject({ ok: false, reason: "too_many_claims" });
  });
});

describe("what a move attacks at once", () => {
  const FEN = "r1bq1rk1/ppppbppp/5n2/4pQB1/2B1P3/2N5/PPP2PPP/R4RK1 b - - 0 10";
  it("finds a double attack, including a discovered one", () => {
    expect(moveAttacks(FEN, "d7d5").targets).toEqual([
      { piece: "queen", square: "f5", defended: true, by: { piece: "bishop", square: "c8" } },
      { piece: "bishop", square: "c4", defended: false, by: { piece: "pawn", square: "d5" } }]);
    expect(moveAttacks(FEN, "d7d6").targets.map(t => t.square)).toEqual(["f5"]);
  });
  it("adds attack facts only when asked, after the line fact", () => {
    const base = buildClaimFacts({ fen: FEN, playedUci: "d7d6", bestUci: ["d7d5"] });
    const more = buildClaimFacts({ fen: FEN, playedUci: "d7d6", bestUci: ["d7d5"], attacks: true });
    expect(more.slice(0, base.length).map(f => f.text)).toEqual(base.map(f => f.text));
    expect(more.at(-2)).toMatchObject({ kind: "threat", data: { phase: "best-move", double: true } });
  });
});
