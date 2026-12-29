import { describe, expect, it } from "vitest";
import { judgeMoves, readKpk } from "../../shared/lessons/kpk.js";
import { FAMILIES, lessonKey } from "../../shared/lessons/opposition.js";
import { LEARN_STEPS } from "../../shared/lessons/opposition-content.js";
import { createLessonService } from "./service.mjs";

const DAY = 86_400_000;
function setup() {
  let state = { cards: {} }; let t = Date.parse("2027-01-01T10:00:00Z"); let n = 1;
  const store = { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
  const svc = createLessonService({ store, now: () => t, seed: () => n++ });
  const raw = () => state.lessons.opposition;
  const item = () => { const l = raw(); const list = l.phase === "baseline" ? l.baseline : l.phase === "practice" ? l.practice : l.tests.at(-1).items; return list.find((i) => !i.closed); };
  const ID = "opposition";
  function solve() {
    let i = item();
    if (i.help !== "full") svc.answer(ID, i.id, i.target);
    for (let k = 0; k < 40 && !item().result; k++) {
      i = item();
      const good = judgeMoves(i.fen).filter((m) => m.result === i.target).sort((a, b) => (a.plies ?? 0) - (b.plies ?? 0));
      svc.move(ID, i.id, good[0].uci);
    }
    expect(item().result).toBe("solved");
    return svc.next(ID, item().id);
  }
  function fail() { const i = item(); svc.answer(ID, i.id, i.target === "win" ? "draw" : "win"); return svc.next(ID, i.id); }
  const learn = () => { for (let s = 1; s <= LEARN_STEPS.length; s++) svc.step(ID, s); };
  return { svc, raw, item, solve, fail, learn, ID, skip: (days) => { t += days * DAY; } };
}
function toWaiting(x) {
  x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail();
  x.learn(); while (x.raw().phase === "practice") x.solve();
}

describe("complete lesson", () => {
  it("measures first without giving anything away", () => {
    const x = setup(); const v = x.svc.start(x.ID);
    expect(v.phase).toBe("baseline"); expect(v.item.needsAnswer).toBe(true);
    for (const secret of ["target", "learner", "family", "why", "answer"]) expect(v.item).not.toHaveProperty(secret);
    const i = x.item(); const r = x.svc.answer(x.ID, i.id, i.target === "win" ? "draw" : "win");
    expect(r).not.toHaveProperty("right"); expect(r.lesson.item).not.toHaveProperty("result"); expect(r.lesson.item.finished).toBe(true);
    x.svc.next(x.ID, i.id); x.fail(); expect(x.fail().phase).toBe("learn");
    expect(x.svc.view(x.ID).baseline).toEqual({ solved: 0, total: 3 });
  });

  it("does not skip teaching steps and then opens practice with full help", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail();
    expect(() => x.svc.step(x.ID, 3)).toThrow("invalid_request");
    x.learn(); const v = x.svc.view(x.ID);
    expect(v.phase).toBe("practice"); expect(v.item).toMatchObject({ help: "full", needsAnswer: false, target: "win" });
    expect(v.item.keySquares.length).toBeGreaterThan(1); expect(v.item.idea).toBeTruthy();
  });

  it("with help a mistake is explained and the position stays", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail(); x.learn();
    const i = x.item(); const bad = judgeMoves(i.fen).find((m) => m.result !== i.target);
    const r = x.svc.move(x.ID, i.id, bad.uci);
    expect(r.mistake.reason).toBeTruthy(); expect(r.lesson.item.fen).toBe(i.fen); expect(x.item().result).toBe(null);
  });

  it("hints come one at a time and only where they are offered", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail(); x.learn();
    expect(() => x.svc.hint(x.ID, x.item().id)).toThrow("no_hints");
    x.solve(); x.solve();
    const i = x.item(); x.svc.answer(x.ID, i.id, i.target);
    expect(x.svc.hint(x.ID, i.id).item).toMatchObject({ hint: 1, hintSquares: [], idea: null, arrow: null });
    expect(x.svc.hint(x.ID, i.id).item.hintSquares.length).toBeGreaterThan(1);
    expect(x.svc.hint(x.ID, i.id).item.idea).toBeTruthy();
    expect(x.svc.hint(x.ID, i.id).item.arrow).toBeTruthy();
  });

  it("an unaided failure brings the same idea back with hints and then without", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail(); x.learn();
    while (x.item().help !== "none") x.solve();
    const before = x.raw().practice.length; const family = x.item().family; x.fail();
    expect(x.raw().practice.length).toBe(before + 2);
    expect(x.raw().practice.slice(-2).map((i) => [i.family, i.help])).toEqual([[family, "ask"], [family, "none"]]);
  });

  it("the test waits seven days, uses only new positions and passes with 5 of 6", () => {
    const x = setup(); toWaiting(x);
    x.skip(6); expect(() => x.svc.startTest(x.ID)).toThrow("test_too_soon"); expect(x.svc.overview().lessons[0].testReady).toBe(false);
    x.skip(1); expect(x.svc.overview().lessons[0].testReady).toBe(true);
    const old = new Set([...x.raw().baseline, ...x.raw().practice].flatMap((i) => i.history).filter((f) => readKpk(f)).map(lessonKey));
    x.svc.startTest(x.ID);
    const items = x.raw().tests[0].items;
    expect(items).toHaveLength(6); expect(new Set(items.map((i) => lessonKey(i.startFen))).size).toBe(6);
    for (const i of items) expect(old.has(lessonKey(i.startFen))).toBe(false);
    expect(x.fail().test).toBe(null);
    for (let i = 0; i < 5; i++) x.solve();
    expect(x.svc.view(x.ID)).toMatchObject({ phase: "passed", test: { solved: 5, total: 6, passed: true, days: 7 }, baseline: { solved: 0 } });
  });

  it("a failed test goes back to practice on what failed, and a new test waits again", () => {
    const x = setup(); toWaiting(x); x.skip(8); x.svc.startTest(x.ID);
    for (let i = 0; i < 6; i++) (x.item().family === "hold" ? x.fail : x.solve)();
    const v = x.svc.view(x.ID); expect(v).toMatchObject({ phase: "practice", test: { solved: 4, passed: false } });
    expect(x.raw().practice.filter((i) => !i.closed).map((i) => [i.family, i.help])).toEqual([["hold", "ask"], ["hold", "none"]]);
    x.solve(); expect(x.solve().phase).toBe("waiting");
    expect(x.svc.view(x.ID).testReady).toBe(false);
  });

  it("covers every family in the test", () => {
    const x = setup(); toWaiting(x); x.skip(7); x.svc.startTest(x.ID);
    expect(new Set(x.raw().tests[0].items.map((i) => i.family))).toEqual(new Set(Object.keys(FAMILIES)));
  });
});
