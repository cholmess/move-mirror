import { describe, expect, it } from "vitest";
import { judgeMoves, readKpk, writeKpk } from "../../shared/lessons/kpk.js";
import { FAMILIES, familyPools, lessonKey, seededRandom } from "../../shared/lessons/opposition.js";
import { LEARN_STEPS } from "../../shared/lessons/opposition-content.js";
import { createLessonService } from "./service.mjs";
import { oppositionLesson } from "./opposition.mjs";

const DAY = 86_400_000;
function setup() {
  let state = { cards: {} }; let t = Date.parse("2027-01-01T10:00:00Z"); let n = 1;
  const store = { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
  const svc = createLessonService({ store, lessons: [oppositionLesson], now: () => t, seed: () => n++ });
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
    expect(x.svc.view(x.ID).baseline).toMatchObject({ solved: 0, total: 3, ideas: [{ id: "attack", solved: 0, total: 1 }, { id: "hold" }, { id: "rook" }] });
  });

  it("one right answer brings a second position; two of two leave that idea out of the practice, not of the test", () => {
    const x = setup(); x.svc.start(x.ID); const known = x.item().family;
    x.solve(); x.fail(); expect(x.fail().phase).toBe("baseline");
    expect(x.raw().baseline.map((i) => i.family).slice(3)).toEqual([known]);
    expect(x.solve()).toMatchObject({ phase: "learn", known: [known], canSkip: false, baseline: { solved: 2, total: 4 } });
    expect(() => x.svc.skip(x.ID)).toThrow("invalid_request");
    x.learn(); expect(x.raw().practice.some((i) => i.family === known)).toBe(false); expect(x.raw().practice.length).toBeGreaterThan(3);
    while (x.raw().phase === "practice") x.solve();
    x.skip(7); x.svc.startTest(x.ID); expect(x.raw().tests[0].items.filter((i) => i.family === known)).toHaveLength(3);
  });

  it("a second position that fails keeps the practice", () => {
    const x = setup(); x.svc.start(x.ID); x.solve(); x.fail(); x.fail();
    expect(x.fail()).toMatchObject({ phase: "learn", known: [] }); x.learn(); expect(x.raw().practice).toHaveLength(8);
  });

  it("someone who shows every idea can go straight to the wait for the test, and one that fails there is practised", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 6; i++) x.solve();
    expect(x.svc.view(x.ID)).toMatchObject({ phase: "learn", canSkip: true });
    expect(x.svc.skip(x.ID)).toMatchObject({ phase: "waiting", testReady: false, skipped: true, rules: { testTotal: 9 } });
    expect(() => x.svc.startTest(x.ID)).toThrow("test_too_soon"); x.skip(7); x.svc.startTest(x.ID);
    for (let i = 0; i < 9; i++) (x.item().family === "hold" ? x.fail : x.solve)();
    expect(x.raw().phase).toBe("practice"); expect(x.item().family).toBe("hold");
  });

  it("opposition marks a measured position only when no new one is left", () => {
    const seen = familyPools().rook.first.concat(familyPools().rook.after).map((k) => ({ history: [writeKpk(k)] }));
    const pick = (items) => oppositionLesson.pick([{ family: "rook", help: "none", measure: true }], { items, random: seededRandom(3) })[0];
    expect(pick([]).repeated).toBeUndefined(); expect(pick(seen).repeated).toBe(true);
  });

  it("reading the whole lesson with nothing left to practise also leads to the wait", () => {
    const x = setup(); x.svc.start(x.ID); for (let i = 0; i < 6; i++) x.solve(); x.learn();
    expect(x.raw().phase).toBe("waiting"); expect(x.raw().practice).toHaveLength(0);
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

  it("the test waits seven days and uses three new positions per idea", () => {
    const x = setup(); toWaiting(x);
    x.skip(6); expect(() => x.svc.startTest(x.ID)).toThrow("test_too_soon"); expect(x.svc.overview().lessons[0].testReady).toBe(false);
    x.skip(1); expect(x.svc.overview().lessons[0].testReady).toBe(true);
    const old = new Set([...x.raw().baseline, ...x.raw().practice].flatMap((i) => i.history).filter((f) => readKpk(f)).map(lessonKey));
    x.svc.startTest(x.ID);
    const items = x.raw().tests[0].items;
    for (const f of Object.keys(FAMILIES)) expect(items.filter((i) => i.family === f)).toHaveLength(3);
    expect(new Set(items.map((i) => lessonKey(i.startFen))).size).toBe(9);
    for (const i of items) expect(old.has(lessonKey(i.startFen))).toBe(false);
    // One miss per idea still passes: two of three in each.
    const missed = new Set(); let v = null;
    for (let i = 0; i < 9; i++) { const f = x.item().family; if (missed.has(f)) v = x.solve(); else { missed.add(f); v = x.fail(); } if (i < 8) expect(v.test).toBe(null); }
    expect(v).toMatchObject({ phase: "passed", test: { solved: 6, total: 9, passed: true, days: 7 }, baseline: { solved: 0 } });
    expect(v.ideas.every((i) => i.passedAt)).toBe(true);
  });

  it("one weak idea fails the test even when the rest is perfect, and only that idea comes back", () => {
    const x = setup(); toWaiting(x); x.skip(8); x.svc.startTest(x.ID);
    let hold = 0;
    for (let i = 0; i < 9; i++) (x.item().family === "hold" && hold++ < 2 ? x.fail : x.solve)();
    const v = x.svc.view(x.ID); expect(v).toMatchObject({ phase: "practice", test: { solved: 7, total: 9, passed: false } });
    expect(v.test.ideas.map((i) => [i.id, i.passed])).toEqual([["attack", true], ["hold", false], ["rook", true]]);
    expect(x.raw().practice.filter((i) => !i.closed).map((i) => [i.family, i.help])).toEqual([["hold", "ask"], ["hold", "none"]]);
    x.solve(); expect(x.solve()).toMatchObject({ phase: "waiting", testReady: false, rules: { testTotal: 3 } });
    x.skip(7); x.svc.startTest(x.ID);
    expect(x.raw().tests[1].items.map((i) => i.family)).toEqual(["hold", "hold", "hold"]);
    x.solve(); x.solve(); expect(x.fail()).toMatchObject({ phase: "passed" });
  });

  it("keeps going with a lesson stored before ideas were judged apart", () => {
    const x = setup(); toWaiting(x); x.skip(7); x.svc.startTest(x.ID);
    const l = x.raw(); delete l.ideas; delete l.work;
    // Six positions: three, two and one, as the first version had.
    const by = (f, n) => l.tests[0].items.filter((i) => i.family === f).slice(0, n);
    l.tests[0].items = [...by("attack", 3), ...by("hold", 2), ...by("rook", 1)];
    for (let i = 0; i < 6; i++) x.solve();
    expect(x.svc.view(x.ID)).toMatchObject({ phase: "passed", test: { solved: 6, total: 6 } });
  });

  it("counts the day's work and says when today's part is done", () => {
    const x = setup(); const now = () => x.svc.overview().lessons[0];
    expect(now()).toMatchObject({ phase: "start", workedToday: 0, doneToday: false });
    x.svc.start(x.ID); for (let i = 0; i < 3; i++) x.fail();
    expect(now()).toMatchObject({ workedToday: 6, doneToday: false });
    for (let s = 1; s <= 4; s++) x.svc.step(x.ID, s);
    expect(now()).toMatchObject({ workedToday: 10, doneToday: true });
    x.svc.step(x.ID, 2); expect(now().workedToday).toBe(10);
    x.skip(1); expect(now()).toMatchObject({ workedToday: 0, doneToday: false });
  });
});
