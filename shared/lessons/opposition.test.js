import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { judgeMoves, pliesToWin, probe, readKpk, writeKpk } from "./kpk.js";
import { CONTRAST_BASE, LEARN_STEPS } from "./opposition-content.js";
import {
  FAMILIES, explainMistake, familyPools, hintIdea, keySquareIndexes, keySquares, lessonKey, opponentMove, pickPosition, playMove, resultReason, seededRandom,
} from "./opposition.js";

const at = (wk, p, bk, turn) => { const s = (n) => "abcdefgh".indexOf(n[0]) + 8 * (Number(n[1]) - 1); return pliesToWin({ wk: s(wk), bk: s(bk), p: s(p), turn }); };

describe("king and pawn against king solver", () => {
  it("counts the wins the published bitbases count", () => {
    // 111,282 wins with the pawn on files a-d, both sides to move (Stockfish's KPK bitbase): twice that on all files.
    let wins = 0;
    for (let p = 8; p < 56; p++) for (let wk = 0; wk < 64; wk++) for (let bk = 0; bk < 64; bk++) for (const turn of [0, 1]) if (pliesToWin({ wk, bk, p, turn })) wins++;
    expect(wins).toBe(2 * 111_282);
  });

  it("knows the textbook positions", () => {
    expect(at("d5", "d4", "d7", 1)).toBeGreaterThan(0);
    expect(at("d5", "d4", "d7", 0)).toBe(0);
    expect(at("d5", "d3", "d7", 0)).toBeGreaterThan(0);
    expect(at("a5", "a4", "a7", 1)).toBe(0);
  });

  it("agrees with chess.js on the legal moves and is the same for a black pawn", () => {
    for (const fen of ["8/3k4/8/3K4/3P4/8/8/8 b - - 0 1", "2k5/8/1PK5/8/8/8/8/8 b - - 0 1", "7k/5K2/6P1/8/8/8/8/8 b - - 0 1"]) {
      const black = writeKpk(readKpk(fen), "b");
      expect(probe(black, "b").result).toBe(probe(fen, "w").result);
      expect(judgeMoves(black).map((m) => m.result).sort()).toEqual(judgeMoves(fen).map((m) => m.result).sort());
    }
  });
});

describe("opposition lesson: what it claims", () => {
  it("a king on a key square wins whoever is to move", () => {
    for (let p = 8; p < 40; p++) {
      if ([0, 7].includes(p & 7)) continue;
      for (const wk of keySquareIndexes(p)) for (let bk = 0; bk < 64; bk++) for (const turn of [0, 1]) {
        const v = pliesToWin({ wk, bk, p, turn }); if (v === null) continue;
        const takes = turn === 1 && Math.max(Math.abs((bk & 7) - (p & 7)), Math.abs((bk >> 3) - (p >> 3))) === 1;
        if (!takes && !v) throw new Error(writeKpk({ wk, bk, p, turn }));
      }
    }
  });

  it("every comment of a model line has its moment", () => {
    for (const lang of ["es", "en", "de"]) {
      const { steps } = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${lang}/lessons.json`, import.meta.url), "utf8")).opposition;
      for (const step of LEARN_STEPS.filter((s) => s.notes)) {
        expect(steps[step.id].notes).toHaveLength(step.notes.length);
        expect(Object.keys(steps[step.id].wrong)).toEqual(Object.keys(step.asks));
      }
    }
  });

  it("model lines are legal, keep the result all the way and name every other right move", () => {
    for (const step of LEARN_STEPS.filter((s) => s.moves)) {
      let fen = step.fen;
      expect(probe(fen, "w").result).toBe(step.result);
      step.moves.forEach((uci, ply) => {
        const moves = judgeMoves(fen); const m = moves.find((x) => x.uci === uci);
        expect(m, `${step.id} ${ply} ${uci}`).toBeTruthy();
        expect(m.result, `${step.id} ${ply} ${m.san}`).toBe(step.result);
        if (step.asks?.[ply]) expect(moves.filter((x) => x.result === step.result && x.uci !== uci).map((x) => x.uci).sort()).toEqual([...step.asks[ply].also].sort());
        fen = m.fen;
      });
      if (["defend", "contrastTurn", "contrastRook"].includes(step.id)) expect(new Chess(fen).isStalemate()).toBe(true);
    }
    expect(probe(CONTRAST_BASE, "w").result).toBe("win");
    expect(keySquares(LEARN_STEPS[0].fen).sort()).toEqual(LEARN_STEPS[0].squares);
  });
});

describe("opposition lesson: exercises", () => {
  it("every start position has the family's result, and enough of them exist", () => {
    for (const [family, target] of Object.entries(FAMILIES)) for (const [turn, list] of Object.entries(familyPools()[family])) {
      expect(list.length, `${family} ${turn}`).toBeGreaterThan(20);
      for (const k of list) expect(pliesToWin(k) > 0).toBe(target === "win");
    }
  });

  it("when the reason is that the king reaches a key square, it does", () => {
    for (const list of Object.values(familyPools().attack)) for (const k of list) {
      let fen = writeKpk(k); if (resultReason(fen) !== "reaches_key") continue;
      for (;;) {
        const now = readKpk(fen); expect(now, writeKpk(k)).toBeTruthy();
        if (keySquareIndexes(now.p).includes(now.wk)) break;
        const u = opponentMove(fen); const c = new Chess(fen); c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); fen = c.fen();
      }
    }
  });

  it("whose turn it is does not give the answer away", () => {
    const pools = familyPools();
    expect(pools.attack.first[0].turn).toBe(0); expect(pools.attack.after[0].turn).toBe(1);
    expect(pools.hold.first[0].turn).toBe(1); expect(pools.hold.after[0].turn).toBe(0);
  });

  it("picks positions not used before, counting mirror images and colours as the same one", () => {
    const random = seededRandom(7); const used = new Set();
    for (let i = 0; i < 60; i++) {
      const { fen } = pickPosition("rook", { used, random, colors: true });
      expect(used.has(lessonKey(fen))).toBe(false); used.add(lessonKey(fen));
    }
  });

  it("following the last hint always finishes the exercise, against the opponent it really meets", () => {
    const random = seededRandom(3);
    for (const [family, target] of Object.entries(FAMILIES)) for (let n = 0; n < 40; n++) {
      let { fen } = pickPosition(family, { random, colors: true });
      const learner = target === "win" ? readKpk(fen).strong : readKpk(fen).strong === "w" ? "b" : "w";
      const history = [fen];
      if (new Chess(fen).turn() !== learner) { const c = new Chess(fen); const u = opponentMove(fen, history); c.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); fen = c.fen(); history.push(fen); }
      let done = null; let own = 0;
      while (!done && own < (target === "draw" ? 8 : 40)) {
        const h = hintIdea(fen);
        const r = playMove({ fen, uci: h.idea === "promote" ? bestPromotion(fen, h.uci, target) : h.uci, history, target });
        expect(r.mistake, `${family} ${fen} ${h.uci}`).toBeUndefined();
        fen = r.fen; history.push(fen); done = r.done; own++;
      }
      if (target === "win") expect(done).toBe("promoted");
    }
  });
});
const bestPromotion = (fen, uci, target) => judgeMoves(fen).find((m) => m.uci.startsWith(uci) && m.result === target).uci;

describe("opposition lesson: feedback", () => {
  it("names what went wrong and shows the answer that proves it", () => {
    // Advancing the pawn instead of taking the opposition.
    const push = explainMistake("8/3k4/8/8/3PK3/8/8/8 w - - 0 1", "d4d5");
    expect(push).toMatchObject({ reason: "push_early", right: { san: "Kd5", idea: "opposition" } });
    // Going to the side: the white king takes the opposition.
    const side = explainMistake("8/3k4/3P4/4K3/8/8/8/8 b - - 0 1", "d7e8");
    expect(side).toMatchObject({ reason: "defender_lost_opposition", reply: { san: "Ke6" }, right: { san: "Kd8", idea: "stay_in_front" } });
    expect(resultReason(CONTRAST_BASE)).toBe("has_opposition");
    expect(resultReason("8/3k4/8/3K4/3P4/8/8/8 w - - 0 1")).toBe("faces_opposition");
    expect(resultReason("8/k7/8/K7/P7/8/8/8 b - - 0 1")).toBe("rook_corner");
  });

  it("every possible mistake in a start position gets a reason and the reply keeps the damage", () => {
    for (const [family, target] of Object.entries(FAMILIES)) for (const k of familyPools()[family].first) {
      const fen = writeKpk(k);
      for (const m of judgeMoves(fen).filter((x) => x.result !== target)) {
        const e = explainMistake(fen, m.uci);
        expect(e.reason).toBeTruthy(); expect(e.right.san).toBeTruthy();
        if (e.reply) { const c = new Chess(m.fen); c.move(e.reply.san); expect(probe(c.fen(), "w").result).toBe(m.result); }
      }
    }
  });
});
