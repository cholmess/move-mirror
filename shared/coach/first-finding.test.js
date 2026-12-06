import { describe, expect, it } from "vitest";
import { buildFirstFinding, pickPositions, replyWasDirect } from "./first-finding.js";

const FEN = "rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3";
// Qh5?? Nxh5: the reply captures the queen.
const row = (gameId, loss = 900) => ({ gameId, moveNumber: 3, patternId: "piece-loss", loss, fen: FEN, moveUci: "d1h5", replyUci: "f6h5", referenceUci: "g1f3" });
const summary = (analyzedGames, patterns) => ({ analyzedGames, patterns });

describe("first finding", () => {
  it("says there is not enough evidence instead of inventing one", () => {
    expect(buildFirstFinding({ summary: summary(4, []), rows: [] })).toMatchObject({ status: "not_enough", analyzedGames: 4, rules: { minGames: 10 } });
    expect(buildFirstFinding({ summary: summary(20, [{ id: "piece-loss", status: "watching", errors: 2 }]), rows: [] }).status).toBe("no_pattern");
  });

  it("reads forcing replies to offer a tentative reply-search hypothesis", () => {
    expect(replyWasDirect(row("g1"))).toBe(true);
    const rows = ["g1", "g2", "g3", "g4", "g5"].map((g, i) => row(g, 900 - i)).concat([{ gameId: "g6", patternId: null }]);
    const f = buildFirstFinding({ summary: summary(30, [{ id: "piece-loss", status: "recurrent", errors: 5, games: 5, opportunities: 40, ratePer100: 12.5 }]), rows });
    expect(f).toMatchObject({ status: "ok", pattern: { id: "piece-loss", errors: 5, shareOfMistakes: 100 }, hypothesis: { category: "reply_search", status: "tentative", evidence: { withReply: 5, direct: 5, elsewhere: 0 } } });
    expect(f.positions).toHaveLength(3);
    expect(new Set(f.positions.map(p => p.gameId)).size).toBe(3);
  });

  it("tells a capture of the moved piece from a capture elsewhere", () => {
    expect(replyWasDirect(row("g1"))).toBe(true); // Qh5?? Nxh5 takes the queen that just moved
    // Nc3-e4 leaves the bishop on b5 undefended; Rxb5 punishes something else.
    expect(replyWasDirect({ fen: "1r2k3/8/8/1B6/8/2N5/8/4K3 w - - 0 1", moveUci: "c3e4", replyUci: "b8b5" })).toBe(false);
    expect(replyWasDirect({ fen: "1r2k3/8/8/1B6/8/2N5/8/4K3 w - - 0 1", moveUci: "c3e4", replyUci: "zzzz" })).toBeNull();
  });

  it("keeps the hypothesis open when the replies are too few", () => {
    const f = buildFirstFinding({ summary: summary(30, [{ id: "piece-loss", status: "recurrent", errors: 2, games: 2 }]), rows: [row("g1"), row("g2")] });
    expect(f.hypothesis.category).toBe("insufficient_evidence");
  });

  it("prefers the coach brain's primary pattern", () => {
    const pats = [{ id: "piece-loss", status: "recurrent", errors: 9 }, { id: "back-rank", status: "recurrent", errors: 3 }];
    expect(buildFirstFinding({ summary: summary(30, pats), rows: [], preferred: "back-rank" }).pattern).toMatchObject({ id: "back-rank", fromCurriculum: true });
  });

  it("fills from the same game only when other games run out", () => {
    expect(pickPositions([row("g1", 5), row("g1", 9), row("g2", 1)]).map(r => r.gameId)).toEqual(["g1", "g2", "g1"]);
  });
});
