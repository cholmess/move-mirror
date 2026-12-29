import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import { passesQualityGate } from "./quality-gate.js";
import { extractPressureFeatures, pressureTargetScore } from "./pressure.js";
import { countSafeReplies, defensiveResource, exchangeGain, threatsAfter } from "./threats.js";
import { buildSparringReview } from "./review.js";
import { chooseAgentMove } from "./policy.js";
import { pickDeterministicTie, mulberry32 } from "./determinism.js";
import { assertNoSpoilers, agentMovePublicDto } from "./dto.js";
import { buildProfileSnapshot, applyReviewToProfile, focusFromPatterns, migrateProfile, emptySparringProfile } from "./profile.js";
import { detectTermination, idempotencyKey, sideToMoveIsAgent } from "./chess-rules.js";
import { sessionToPgn } from "./pgn.js";
import { pauseClock, switchClockAfterMove, timeoutResult } from "./clock.js";
import { SPARRING_DOSE_ELIGIBLE, SPARRING_TRANSFER_ELIGIBLE } from "./constants.js";

const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";

describe("sparring quality gate", () => {
  it("rejects large loss for strong style", () => {
    const gate = passesQualityGate({
      style: "strong",
      rank: 2,
      bestScore: { cp: 50, mate: null, numeric: 50 },
      candidateScore: { cp: 10, mate: null, numeric: 10 },
      fen,
      uci: "d7d5",
      agentColor: "black",
    });
    expect(gate.eligible).toBe(false);
  });

  it("allows rank 1 always", () => {
    const gate = passesQualityGate({
      style: "strong",
      rank: 1,
      bestScore: { cp: 50, mate: null, numeric: 50 },
      candidateScore: { cp: 50, mate: null, numeric: 50 },
      fen,
      uci: "e7e5",
      agentColor: "black",
    });
    expect(gate.eligible).toBe(true);
  });
});

/** Position after `uci`, with the position before it. */
function after(before, uci) {
  const chess = new Chess(before);
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return [before, chess.fen()];
}

describe("threats", () => {
  it("sees a quiet move that attacks a loose piece", () => {
    // ...a6-a5? no: the pawn goes b6-b5 and hits the bishop on c4.
    const [a, b] = after("4k3/8/1p6/8/2B5/8/8/4K3 b - - 0 1", "b6b5");
    expect(threatsAfter(a, b)).toEqual([expect.objectContaining({ kind: "piece", square: "c4", piece: "b", fresh: true })]);
  });
  it("does not count a protected piece of equal value, nor a plain capture", () => {
    const [a, b] = after("4k3/8/8/4n3/8/2P5/3P4/4K1B1 b - - 0 1", "e5d3"); // knight gives check
    expect(threatsAfter(a, b)).toEqual([]);
    const [c, d] = after("4k3/8/2n5/8/3P4/2P5/8/4K3 b - - 0 1", "c6d4"); // takes a protected pawn
    expect(threatsAfter(c, d)).toEqual([]);
  });
  it("sees a mate threat that is not a check", () => {
    // Scholar's mate: the queen comes to h5 and Qxf7 is next.
    const [a, b] = after("rnbqkbnr/pppp1ppp/8/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 0 3", "d1f3");
    expect(threatsAfter(a, b)[0]).toMatchObject({ kind: "mate", san: "Qxf7#" });
  });
  it("marks a threat that was already there as not fresh", () => {
    const [a, b] = after("4k2r/8/8/1p6/2B5/8/8/4K3 b - - 0 1", "h8h7");
    expect(threatsAfter(a, b)).toEqual([expect.objectContaining({ square: "c4", fresh: false })]);
  });
  it("plays out the exchange on a square", () => {
    const chess = new Chess("3rk3/3r4/8/8/3P4/8/3R4/3RK3 b - - 0 1");
    expect(exchangeGain(chess, "d4", "b")).toBe(0); // rook for pawn, twice protected
    chess.remove("d1"); chess.remove("d2");
    expect(exchangeGain(chess, "d4", "b")).toBe(1);
  });
  it("counts the replies that hold and names the idea of the best one", () => {
    const [a, b] = after("4k3/8/1p6/8/2B5/8/8/4K3 b - - 0 1", "b6b5");
    const threats = threatsAfter(a, b);
    const legal = new Chess(b).moves().length;
    const safe = countSafeReplies(b);
    expect(safe).toBeGreaterThan(0);
    expect(safe).toBeLessThan(legal);
    expect(defensiveResource(b, "c4b5", threats)).toBe("capture_attacker");
    expect(defensiveResource(b, "c4b3", threats)).toBe("move_attacked_piece");
  });
  it("names answers to a check", () => {
    const [, b] = after("4k2r/8/8/8/8/8/3B4/6K1 b - - 0 1", "h8g8");
    expect(defensiveResource(b, "d2g5", [], "g8")).toBe("block_or_interpose");
    expect(defensiveResource(b, "g1f2", [], "g8")).toBe("create_escape_square");
  });
});

describe("sparring pressure", () => {
  const bishopHit = "4k3/8/1p6/8/2B5/8/8/4K3 b - - 0 1";
  it("gives a capture without a threat no practice value", () => {
    const f = extractPressureFeatures("4k3/8/2n5/8/3P4/2P5/8/4K3 b - - 0 1", "c6d4", "white", {}, ["c6d4", "c3d4"]);
    expect(f.threats).toEqual([]);
    expect(f.likelyDefensiveResource).toBe(null);
    expect(pressureTargetScore(f, {})).toBe(0);
  });
  it("practises the player's own recurrent mistakes when they are known", () => {
    const own = { focus: [{ patternId: "piece-loss", weight: 1 }] };
    const hit = extractPressureFeatures(bishopHit, "b6b5", "white", own, ["b6b5", "c4b5"]);
    expect(hit.practises).toEqual(["piece-loss"]);
    const quiet = extractPressureFeatures(bishopHit, "e8e7", "white", own, ["e8e7", "e1e2"]);
    expect(quiet.practises).toEqual([]);
    expect(pressureTargetScore(hit, own)).toBeGreaterThan(pressureTargetScore(quiet, own));
  });
});

describe("determinism", () => {
  it("seeded tie-break is stable", () => {
    const pool = [
      { uci: "a7a6", finalScore: 2 },
      { uci: "b7b6", finalScore: 2 },
    ];
    const a = pickDeterministicTie(pool, "seed-1", "turn-3");
    const b = pickDeterministicTie(pool, "seed-1", "turn-3");
    expect(a?.uci).toBe(b?.uci);
    expect(mulberry32(123)()).toBeGreaterThanOrEqual(0);
  });
});

describe("policy", () => {
  it("falls back to best when none pass gate", () => {
    const result = chooseAgentMove({
      fen,
      agentColor: "black",
      userColor: "white",
      multiPvLines: [
        { multipv: 1, score: { cp: 40, mate: null, numeric: 40 }, firstMoveUci: "e7e5", pvUci: ["e7e5"] },
        { multipv: 2, score: { cp: -200, mate: null, numeric: -200 }, firstMoveUci: "f7f6", pvUci: ["f7f6"] },
      ],
      style: "strong",
      profileSnapshot: buildProfileSnapshot({ patternId: "allowed-forcing-reply" }),
      seed: "test",
      turnKey: "k1",
    });
    expect(result.chosen.rank).toBe(1);
  });
});

describe("targeting weaknesses", () => {
  const start = "4k3/8/1p6/8/2B5/8/8/4K3 b - - 0 1";
  const line = (multipv, uci, reply, cp) => ({ multipv, score: { cp, mate: null, numeric: cp }, firstMoveUci: uci, pvUci: [uci, reply] });
  const choose = (threatLoss, style = "balanced") => chooseAgentMove({ fen: start, agentColor: "black", userColor: "white", style, seed: "s", turnKey: "t",
    multiPvLines: [line(1, "e8e7", "e1e2", -300), line(2, "b6b5", "c4b5", -300 - threatLoss)],
    profileSnapshot: buildProfileSnapshot({ focus: [{ patternId: "piece-loss", weight: 1 }] }) });

  it("prefers a slightly worse move that practises the weakness", () => {
    expect(choose(40).chosen).toMatchObject({ uci: "b6b5", rank: 2 });
  });
  it("never leaves the style's quality limit for it", () => {
    expect(choose(40, "strong").chosen.rank).toBe(1);
    expect(choose(90).chosen.rank).toBe(1);
  });
  it("takes the three most pressing recurrent patterns it can practise", () => {
    const p = (id, priority, status = "recurrent") => ({ id, priority, status });
    expect(focusFromPatterns([p("missed-mate", 99), p("closed-center", 5), p("piece-loss", 50), p("missed-capture", 20, "watching"), p("forcing-reply", 30), p("endgame-decisions", 1)])
      .map((f) => f.patternId)).toEqual(["piece-loss", "forcing-reply", "closed-center"]);
  });
  it("drops the resource counts guessed before v2 but keeps the totals", () => {
    expect(migrateProfile({ version: "sparring-profile-v1", sessions: 4, byResource: { countercheck: { faced: 9 } } })).toMatchObject({ sessions: 4, byResource: {} });
  });
});

describe("review", () => {
  const moment = (status, extra = {}) => ({ ply: 2, agentCreated: true, evaluation: { status }, practises: ["piece-loss"],
    threat: { kind: "piece", piece: "b", square: "c4" }, defensiveResource: "move_attacked_piece", ...extra });
  const session = { id: "s", profileSnapshot: { patternId: "allowed-forcing-reply", focus: [{ patternId: "piece-loss", weight: 1 }] } };
  it("names the missed threat and leaves unverified moves out of the count", () => {
    const review = buildSparringReview(session, [moment("incorrect"), moment("verified_best"), moment("unverified")]);
    expect(review).toMatchObject({ opportunityCount: 2, resolvedCount: 1, needsPracticeCount: 1, unverifiedCount: 1, focus: [{ patternId: "piece-loss", moments: 2 }] });
    expect(review.moments[0]).toMatchObject({ explanationKey: "sparring.review.missedPieceThreat", explanationParams: { piece: "b", square: "c4" } });
    expect(review.moments[2].explanationKey).toBe("sparring.review.unverified");
    const profile = applyReviewToProfile(emptySparringProfile(), review);
    expect(profile.opportunitiesFaced).toBe(2);
    expect(profile.byResource.move_attacked_piece).toMatchObject({ faced: 2, resolved: 1, errors: 1 });
  });
});

describe("no-spoiler dto", () => {
  it("public agent payload stays minimal", () => {
    const dto = agentMovePublicDto({
      moveUci: "e7e5",
      moveSan: "e5",
      sessionStatus: "active",
      clock: { mode: "untimed" },
    });
    expect(assertNoSpoilers(dto)).toBe(true);
    expect(Object.keys(dto).sort()).toEqual(["clock", "moveSan", "moveUci", "sessionStatus"]);
  });
});

describe("chess rules", () => {
  it("detects checkmate", () => {
    const chess = new Chess("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
    expect(detectTermination(chess)?.termination).toBe("checkmate");
  });

  it("idempotency key stable", () => {
    expect(idempotencyKey("s1", fen, 2)).toContain("s1");
  });

  it("agent turn detection", () => {
    expect(sideToMoveIsAgent(fen, "white")).toBe(true);
  });
});

describe("profile separation", () => {
  it("review updates sparring profile with dose false", () => {
    const profile = applyReviewToProfile(emptySparringProfile(), {
      completedAt: new Date().toISOString(),
      moments: [
        {
          agentCreated: true,
          resolved: false,
          evaluationStatus: "incorrect",
          defensiveResource: "capture_attacker",
          hintUsed: false,
        },
      ],
    });
    expect(profile.doseEligible).toBe(SPARRING_DOSE_ELIGIBLE);
    expect(profile.transferEligible).toBe(SPARRING_TRANSFER_ELIGIBLE);
    expect(profile.byResource.capture_attacker.errors).toBe(1);
  });
});

describe("clock", () => {
  it("timeout awards win to opponent", () => {
    const t = timeoutResult({
      mode: "10+0",
      whiteRemainingMs: 0,
      blackRemainingMs: 600_000,
      activeColor: null,
      status: "paused",
    }, "epoch-timeout-test");
    expect(t?.result).toBe("0-1");
  });
});

describe("pgn", () => {
  it("tags training game", () => {
    const pgn = sessionToPgn({
      mode: "full_game",
      userColor: "white",
      movesSan: ["e4", "e5"],
      result: "*",
    });
    expect(pgn).toContain('[TrainingGame "true"]');
    expect(pgn).toContain("MoveMirror Sparring");
  });
});
