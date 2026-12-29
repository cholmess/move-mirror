import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { positionKey } from "../../shared/positions/seen.js";
import { NONE, leftBehind } from "../../shared/lessons/material.js";
import { LEARN_STEPS } from "../../shared/lessons/material-content.js";
import { createLessonService } from "./service.mjs";
import { createMaterialLesson, ownPosition } from "./material.mjs";

const ID = "material"; const DAY = 86_400_000;
// A knight that leaves the bishop on d4 alone, and castling with the bishop on b5 attacked by a pawn.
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
    const x = setup({ ownRows: () => [ownRow, dangerRow] }); x.begin();
    expect(x.raw().baseline.some((i) => i.own)).toBe(false);
    const own = x.raw().practice.filter((i) => i.own); expect(own.map((i) => i.family).sort()).toEqual(["leave", "threat"]);
    for (const i of own) for (const uci of Object.keys(i.bad)) expect(uci === i.idea || leftBehind(i.startFen, uci).moves.length > 0 || uci === "e1g1").toBe(true);
    // A position drilled lately in another mode waits.
    const y = setup({ ownRows: () => [ownRow], recent: () => new Map([[positionKey(ownRow.fen), 1]]) }); y.begin();
    expect(y.raw().practice.some((i) => i.own)).toBe(false);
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
