import { describe, expect, it } from "vitest";
import { createContextsService } from "./service.mjs";

const FEN = "r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 20";
function game(i) {
  return { id: `g${i}`, fingerprint: `f${i}`, chess: { movesUci: Array.from({ length: 60 }, () => "e2e4") },
    players: { playerResolution: { playerColor: "white" } }, timing: { startedAt: "2026-11-01T10:00:00.000Z", timeControl: { initialSeconds: 600, incrementSeconds: 0 } },
    sources: [{ rawSha256: `h${i}` }] };
}
// Clocks: plenty of time until ply 40, then under 2 minutes.
const pgn = Array.from({ length: 60 }, (_, i) => `{[%clk 0:${i < 40 ? "09" : "01"}:00]}`).join(" ");

describe("contexts service", () => {
  const games = Array.from({ length: 10 }, (_, i) => game(i));
  // Per game: 20 own moves early (ply 1..39, no errors) and 10 late (ply 41..59, 3 errors).
  const rows = games.flatMap((g) => Array.from({ length: 30 }, (_, k) => {
    const ply = k < 20 ? 2 * k + 1 : 41 + 2 * (k - 20);
    const late = k >= 20;
    return { gameId: g.id, ply, moveNumber: (ply + 1) / 2, fen: FEN.replace(" 0 20", ` 0 ${k + 2}`), moveUci: "a2a3",
      referenceUci: "a2a4", referenceSan: "a4", loss: late && k < 23 ? 250 : 5, context: { closed: false, endgame: false } };
  }));
  const service = createContextsService({ patterns: { personalGames: () => games, decisionRows: () => rows }, readRawPgns: () => [pgn] });

  it("finds the low-clock weak spot from the raw PGN clocks", () => {
    const summary = service.summary();
    expect(summary.decisions).toBe(300);
    expect(summary.gamesWithClock).toBe(10);
    const weak = summary.weak.find((c) => c.id === "clock-low");
    // The first late move (ply 41) still started with 9 minutes: the clock counts before the move.
    expect(weak).toMatchObject({ errors: 20, decisions: 90, games: 10, isWeak: true });
    expect(weak.examples).toHaveLength(5);
    expect(weak.examples[0]).toMatchObject({ lossCp: 250, referenceSan: "a4" });
    expect(weak.practicePositions).toBe(12);
    expect(weak).not.toHaveProperty("errorRows");
  });

  it("drills the costliest positions of each weak context", () => {
    const drills = service.drillRows();
    expect(drills.filter((r) => r.contextId === "clock-low")).toHaveLength(12);
    expect(drills[0]).not.toHaveProperty("contexts");
  });

  it("leaves clock contexts out when games have no clocks", () => {
    const noClock = createContextsService({ patterns: { personalGames: () => games, decisionRows: () => rows } });
    const summary = noClock.summary();
    expect(summary.gamesWithClock).toBe(0);
    expect(summary.dimensions.find((d) => d.id === "clock").decisions).toBe(0);
  });
});
