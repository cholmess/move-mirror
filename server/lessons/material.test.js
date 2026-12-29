import { readFileSync } from "node:fs";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { positionKey } from "../../shared/positions/seen.js";
import { NONE, leftBehind } from "../../shared/lessons/material.js";
import { LEARN_STEPS } from "../../shared/lessons/material-content.js";
import { createLessonService } from "./service.mjs";
import { createMaterialLesson, ownPosition } from "./material.mjs";

const ID = "material"; const DAY = 86_400_000;
// A knight that leaves the bishop on d4 alone, and castling with the bishop on b5 attacked by a pawn.
const cp = (value) => async (fen) => ({ lines: [{ firstMoveUci: "a1a2", score: { cp: value(fen), mate: null } }] });
const ownRow = { patternId: "piece-loss", gameId: "g1", fen: "5rk1/ppq2ppp/2n1pn2/8/3B4/5N2/PPP1QPPP/5RK1 w - - 0 14", moveUci: "f3e5", replyUci: "c6d4", referenceUci: "f1d1" };
const dangerRow = { patternId: "piece-loss", gameId: "g2", fen: "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4", moveUci: "e1g1", replyUci: "a6b5", referenceUci: "b5a4" };

function setup(options = {}) {
  let state = {}; let t = Date.parse("2027-01-01T10:00:00Z"); let n = options.seed ?? 1;
  const store = { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
  const svc = createLessonService({ store, lessons: [createMaterialLesson(options)], now: () => t, seed: () => n++ });
  const raw = () => state.lessons.material;
  const item = () => { const l = raw(); return (l.phase === "baseline" ? l.baseline : l.phase === "practice" ? l.practice : l.tests.at(-1).items).find((i) => !i.closed); };
  function solve() {
    const i = item(); svc.answer(ID, i.id, i.truth);
    if (!item().result) svc.move(ID, i.id, i.best);
    expect(item().result).toBe("solved"); return svc.next(ID, i.id);
  }
  const fail = () => { const i = item(); svc.giveUp(ID, i.id); return svc.next(ID, i.id); };
  const learn = () => { for (let s = 1; s <= LEARN_STEPS.length; s++) svc.step(ID, s); };
  const begin = () => { svc.start(ID); for (let i = 0; i < 3; i++) fail(); learn(); };
  return { svc, raw, item, solve, fail, begin, skip: (d) => { t += d * DAY; } };
}

describe("material lesson", () => {
  it("measures without giving the answer away, not even in what it sends", () => {
    const x = setup(); const v = x.svc.start(ID);
    for (const secret of ["truth", "whyFacts", "look", "counts", "best", "bad", "family"]) expect(v.item).not.toHaveProperty(secret);
    const r = x.svc.answer(ID, x.item().id, x.item().truth === NONE ? "a1" : NONE);
    expect(r).not.toHaveProperty("right"); expect(r.lesson.item).not.toHaveProperty("truth");
  });

  it("goes from start to a passed test with positions that never repeat", () => {
    const x = setup(); x.begin(); while (x.raw().phase === "practice") x.solve();
    x.skip(7); x.svc.startTest(ID);
    for (const f of ["threat", "take", "leave"]) {
      const items = x.raw().tests[0].items.filter((i) => i.family === f); expect(items).toHaveLength(3);
      expect(items.filter((i) => i.truth === NONE)).toHaveLength(1);
    }
    const all = [...x.raw().baseline, ...x.raw().practice, ...x.raw().tests[0].items].map((i) => positionKey(i.startFen));
    expect(new Set(all).size).toBe(all.length);
    for (let i = 0; i < 9; i++) x.solve();
    expect(x.svc.view(ID)).toMatchObject({ phase: "passed", test: { solved: 9, passed: true } });
  });

  it("always answering 'none' passes no idea", () => {
    const x = setup({ seed: 40 }); x.begin(); while (x.raw().phase === "practice") x.solve();
    x.skip(7); x.svc.startTest(ID);
    for (let k = 0; k < 9; k++) { const i = x.item(); x.svc.answer(ID, i.id, NONE); x.svc.next(ID, i.id); }
    expect(x.raw().phase).toBe("practice"); expect(x.svc.view(ID).ideas.every((i) => !i.passedAt)).toBe(true);
  });

  it("every wrong move of every exercise gets a reason that the board or the engine backs", () => {
    const x = setup(); x.begin(); const seen = new Set();
    while (x.item().help !== "none") {
      const i = x.item(); x.svc.answer(ID, i.id, i.truth);
      if (!x.item().result) for (const uci of Object.keys(i.bad)) {
        const { mistake, lesson } = x.svc.move(ID, i.id, uci); seen.add(mistake.reason);
        expect(mistake.san).toBeTruthy(); expect(lesson.item.fen).toBe(i.startFen);
        if (["drops", "still_there"].includes(mistake.reason)) { const c = new Chess(i.startFen); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); expect(c.get(mistake.square).type).toBe(mistake.piece); expect(c.move(mistake.reply.san).captured).toBeTruthy(); }
      }
      if (!x.item().result) x.svc.move(ID, i.id, i.best);
      x.svc.next(ID, i.id);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("accepts any move that keeps the material, not only the best one", () => {
    const x = setup(); x.begin(); const i = x.item(); x.svc.answer(ID, i.id, i.truth);
    const other = new Chess(i.startFen).moves({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ""}`).find((u) => !i.bad[u] && u !== i.best);
    expect(other).toBeTruthy(); const v = x.svc.move(ID, i.id, other).lesson;
    expect(v.item).toMatchObject({ result: "solved", playedBest: false }); expect(v.item.best.san).toBeTruthy();
  });

  it("hints go from where to look to the pieces and the counts, then the move", () => {
    const x = setup(); x.begin(); while (x.item().help !== "ask" || x.item().truth === NONE) x.solve();
    const i = x.item(); const hint = () => x.svc.hint(ID, i.id).item;
    expect(hint()).not.toHaveProperty("look"); expect(hint().look).toContain(i.truth); expect(hint().counts.length).toBeGreaterThan(0);
    expect(() => hint()).toThrow("no_hints");
    expect(x.svc.answer(ID, i.id, i.truth).lesson.item).toMatchObject({ canHint: true, arrow: null });
    expect(hint().arrow).toEqual({ from: i.best.slice(0, 2), to: i.best.slice(2, 4) });
  });

  it("uses the player's own mistakes in practice, never to measure", () => {
    expect(ownPosition(ownRow)).toMatchObject({ family: "leave", answer: "d4", idea: "f3e5", own: { gameId: "g1", moveNumber: 14 } });
    expect(ownPosition(dangerRow)).toMatchObject({ family: "threat", answer: "b5" });
    expect(ownPosition({ ...ownRow, patternId: "missed-mate" })).toBe(null);
    const x = setup({ ownRows: () => [ownRow, dangerRow], analyse: cp(() => 0) }); x.begin();
    expect(x.raw().baseline.some((i) => i.own)).toBe(false);
    const own = x.raw().practice.filter((i) => i.own); expect(own.map((i) => i.family).sort()).toEqual(["leave", "threat"]);
    for (const i of own) expect(Object.keys(i.bad)).toEqual([i.family === "leave" ? "f3e5" : "e1g1"]);
    // Without an engine nobody could judge the other moves.
    const none = setup({ ownRows: () => [ownRow, dangerRow] }); none.begin(); expect(none.raw().practice.some((i) => i.own)).toBe(false);
    // A position drilled lately in another mode waits.
    const y = setup({ ownRows: () => [ownRow], analyse: cp(() => 0), recent: () => new Map([[positionKey(ownRow.fen), 1]]) }); y.begin();
    expect(y.raw().practice.some((i) => i.own)).toBe(false);
  });

  describe("moves in the player's own positions", () => {
    // Scores are for the side to move, which after the player's move is the opponent.
    async function own(analyse, uci) {
      const x = setup({ ownRows: () => [ownRow], analyse }); x.begin(); while (!x.item().own) x.solve();
      const i = x.item(); x.svc.answer(ID, i.id, i.truth);
      return { x, i, r: await x.svc.playMove(ID, i.id, uci) };
    }
    const after = (uci) => { const c = new Chess(ownRow.fen); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) }); return c.fen(); };
    it("one that loses according to Stockfish is wrong even when the count sees nothing", async () => {
      expect(leftBehind(ownRow.fen, "a2a3").moves).toHaveLength(0);
      const { x, r } = await own(cp((fen) => (fen === after("a2a3") ? 300 : 0)), "a2a3");
      expect(r.mistake).toMatchObject({ uci: "a2a3" }); expect(x.item().result).toBe(null); expect(x.item().bad).toHaveProperty("a2a3");
    });
    it("one that Stockfish finds as good as the best is right, and near the limit too", async () => {
      expect((await own(cp(() => 0), "a2a3")).r.lesson.item).toMatchObject({ result: "solved", reason: "kept" });
      expect((await own(cp((fen) => (fen === after("a2a3") ? 169 : 0)), "a2a3")).r.lesson.item.result).toBe("solved");
      expect((await own(cp((fen) => (fen === after("a2a3") ? 170 : 0)), "a2a3")).r.mistake).toBeTruthy();
    });
    it("one that could not be checked counts neither way", async () => {
      const { r } = await own(async () => { throw new Error("engine"); }, "a2a3");
      expect(r.mistake).toBeUndefined(); expect(r.lesson.item).toMatchObject({ result: "unchecked", reason: "unchecked" });
    });
    it("an unaided one that could not be checked is followed by a checked position", async () => {
      const x = setup({ ownRows: () => [ownRow], analyse: async () => { throw new Error("engine"); } }); x.begin();
      while (x.item().help !== "none" || x.item().family !== "leave") x.solve();
      const s = x.raw().practice.find((i) => i.id === x.item().id); const n = x.raw().practice.length;
      Object.assign(s, { startFen: ownRow.fen, fen: ownRow.fen, truth: "d4", idea: "f3e5", best: "f1d1", bad: { f3e5: "c6d4" }, own: { gameId: "g1" } });
      x.svc.answer(ID, s.id, "d4"); await x.svc.playMove(ID, s.id, "a2a3"); x.svc.next(ID, s.id);
      expect(x.raw().practice).toHaveLength(n + 1); expect(x.raw().practice.at(-1)).toMatchObject({ family: "leave", help: "none", own: null });
    });
    it("bank positions and illegal moves do not ask the engine", async () => {
      let calls = 0; const x = setup({ analyse: async () => { calls++; return null; } }); x.begin();
      const i = x.item(); x.svc.answer(ID, i.id, i.truth); await expect(x.svc.playMove(ID, i.id, "a1a1")).rejects.toThrow("invalid_move");
      await x.svc.playMove(ID, i.id, i.best); expect(calls).toBe(0); expect(x.item().result).toBe("solved");
    });
  });

  it("a test never repeats a position: an idea without enough new ones is left out and not passed", () => {
    const bank = JSON.parse(readFileSync(new URL("../../shared/lessons/material-positions.json", import.meta.url), "utf8"));
    // Enough positions to practise "threat", but only one where nothing is threatened, used below before the test.
    let left = 1; const small = bank.filter((p) => p.family !== "threat" || p.answer !== NONE || left-- > 0);
    const x = setup({ bank: small, seed: 5 }); x.begin(); while (x.raw().phase === "practice") x.solve();
    x.raw().practice[0].startFen = small.find((p) => p.family === "threat" && p.answer === NONE).fen;
    x.skip(7); const v = x.svc.startTest(ID);
    expect(v).toMatchObject({ phase: "test", exhausted: ["threat"] }); expect(x.raw().tests[0].items.map((i) => i.family).sort()).toEqual(["leave", "leave", "leave", "take", "take", "take"]);
    for (let k = 0; k < 6; k++) x.solve();
    const end = x.svc.view(ID); expect(end).toMatchObject({ phase: "waiting", testReady: false, passedAt: null, test: { solved: 6, passed: false }, rules: { testTotal: 0 } });
    expect(end.ideas.map((i) => [i.id, Boolean(i.passedAt)])).toEqual([["threat", false], ["take", true], ["leave", true]]);
    expect(() => x.svc.startTest(ID)).toThrow("test_too_soon");
  });

  it("help only marks squares with a piece on the board shown", () => {
    for (let seed = 1; seed < 60; seed += 20) {
      const x = setup({ seed }); x.begin();
      while (x.item().help === "full") { const { fen, look } = x.svc.view(ID).item; for (const s of look) expect(new Chess(fen).get(s), `${fen} ${s}`).toBeTruthy(); x.solve(); }
    }
  });

  it("the piece that moves can be pointed at where it stands", () => {
    const row = { patternId: "piece-loss", gameId: "g", fen: "4k3/8/3p4/8/8/2N5/8/4K3 w - - 0 1", moveUci: "c3e5", replyUci: "d6e5", referenceUci: "c3d5" };
    const lesson = createMaterialLesson(); const i = { ...row, truth: "e5", idea: "c3e5" };
    expect(lesson.isRight(i, "c3")).toBe(true); expect(lesson.isRight(i, "e5")).toBe(true); expect(lesson.isRight(i, NONE)).toBe(false);
  });
});
