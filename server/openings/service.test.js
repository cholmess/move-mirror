import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { createOpeningsService, createOpeningsStore } from "./service.mjs";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// Legal shuffles after the opening moves so every game reaches move 13.
const QG = "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 Rc1 Bb7 Be2 Nbd7 O-O c5 Qc2 Rc8 Rfd1 Qe8 Qb1 Qd8 Qc2 Qe8";
const IT = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8 Nf1 Be6 Ng3 Qd7 Nh2 Qe7 Nf3 Qd7";
function toUci(san) {
  const chess = new Chess(); return san.split(" ").map((m) => { const mv = chess.move(m); return mv.from + mv.to + (mv.promotion ?? ""); });
}
function game(i, moves, result) {
  return { id: `g${i}`, fingerprint: `f${i}`, archived: false, chess: { startingFen: START, movesUci: toUci(moves), result },
    players: { white: { name: "them" }, black: { name: "me" }, playerResolution: { playerColor: "black" } },
    timing: { startedAt: `2026-11-${String(10 + (i % 18)).padStart(2, "0")}T10:00:00.000Z` }, provenance: {}, metadata: { url: null } };
}

let root, calls, scores;
function make(games, rows = []) {
  calls = [];
  const patterns = { personalGames: () => games, decisionRows: () => rows };
  const evaluate = async (body) => { calls.push(body); const numeric = scores(body); return numeric === null ? { verified: false } : { verified: true, best: { score: { numeric } } }; };
  return createOpeningsService({ store: createOpeningsStore(root), patterns, evaluate, analyzerSignature: () => "sf:test" });
}
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "openings-")); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("openings service", () => {
  const games = [...Array.from({ length: 10 }, (_, i) => game(i, QG, "1-0")), ...Array.from({ length: 30 }, (_, i) => game(100 + i, IT, "0-1"))];

  it("evaluates the position before the player's 13th move once and flags the gap", async () => {
    // Clearly worse after the Queen's Gambit in 6 of 10 games; fine in the Italian.
    const qgFens = new Set();
    scores = (body) => (qgFens.has(body.fen) ? -250 : 15);
    const service = make(games);
    const decisionFen = (moves) => { const c = new Chess(); toUci(moves).slice(0, 25).forEach((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4) })); return c.fen(); };
    qgFens.add(decisionFen(QG));
    await service.update();
    expect(calls).toHaveLength(40);
    expect(calls[0].moveUci).toBe(toUci(QG)[25]);
    const summary = service.summary();
    expect(summary.evaluatedGames).toBe(40);
    expect(summary.gaps).toHaveLength(1);
    expect(summary.gaps[0]).toMatchObject({ color: "black", id: "1.d4", n: 10, bad: 10 });
    expect(summary.gaps[0].children.map((c) => c.id)).toEqual(["queens-gambit-declined"]);
    expect(summary.gaps[0].recommendation).toMatchObject({ id: "queens-gambit-declined", basis: "default" });

    await service.update();
    expect(calls).toHaveLength(40);
    expect(service.needsUpdate()).toBe(false);
  });

  it("keeps unverified results out so they are retried", async () => {
    scores = () => null;
    const service = make(games.slice(0, 3));
    await service.update();
    expect(service.summary().evaluatedGames).toBe(0);
    expect(service.needsUpdate()).toBe(true);
  });

  it("offers opening mistakes from gap games as drill rows", async () => {
    scores = (body) => (body.moveUci === toUci(QG)[25] ? -300 : 10);
    const rows = [
      { gameId: "g1", moveNumber: 7, fen: START, moveUci: "a2a3", referenceUci: "e2e4", loss: 180 },
      { gameId: "g1", moveNumber: 20, fen: START, moveUci: "a2a3", referenceUci: "e2e4", loss: 400 },
      { gameId: "g2", moveNumber: 5, fen: START, moveUci: "a2a3", referenceUci: "e2e4", loss: 60 },
      { gameId: "g100", moveNumber: 6, fen: START, moveUci: "a2a3", referenceUci: "e2e4", loss: 500 },
    ];
    const service = make(games, rows);
    await service.update();
    expect(service.drillRows()).toEqual([expect.objectContaining({ gameId: "g1", moveNumber: 7, openingId: "1.d4", openingColor: "black" })]);
    expect(service.summary().gaps[0].practicePositions).toBe(1);
  });
});
