/**
 * Complete lessons. Every lesson goes through
 *   start → baseline (no feedback) → learn → practice (full help, help on request, none)
 *   → waiting (7 days) → test (new positions, no help) → passed, or back to practice on the ideas that failed.
 * This file is what all lessons share: the parts, the order of help, the test by separate ideas and the time spent
 * each day. What an exercise is, and what counts as right, comes from the lesson itself (opposition.mjs,
 * material.mjs); see docs/lessons.md for the shape of a lesson.
 * State lives in the daily store under `lessons`. It never writes pattern mastery, transfer cohorts, the ledger or
 * the player's level.
 */
import { randomInt, randomUUID } from "node:crypto";
import { DAY_MS } from "../../shared/daily/srs.js";
import { localDay } from "../../shared/daily/metrics.js";
import { PART_MINUTES } from "../../shared/lessons/plan.js";
import { seededRandom } from "../../shared/lessons/random.js";

export const LESSON_BASE = Object.freeze({
  testAfterDays: 7,
  // Each idea is tested and passed on its own: a good result in one cannot hide another that fails.
  perIdea: 3,
  passPerIdea: 2,
});
const WORK_DAYS = 14;
const IN_PROGRESS = ["baseline", "learn", "practice", "test"];

export function createLessonService({ store, lessons, now = () => Date.now(), seed = () => randomInt(1, 2 ** 31), record = () => {} }) {
  const defs = new Map(lessons.map((d) => [d.id, d]));
  const iso = (t = now()) => new Date(t).toISOString();
  const today = () => localDay(now());
  const definition = (id) => { const d = defs.get(id); if (!d) throw new Error("lesson_not_found"); return d; };
  const initial = (d) => ({ version: d.rules.version, phase: "start", learnStep: 0, baseline: [], practice: [], tests: [], ideas: {}, work: {}, startedAt: null, practisedAt: null, testDueAt: null, passedAt: null });
  const read = (d) => ({ ideas: {}, work: {}, ...(store.read().lessons?.[d.id] ?? initial(d)) });
  const mutate = (d, fn) => store.mutate((s) => {
    s.lessons ??= {}; const l = (s.lessons[d.id] ??= initial(d));
    l.ideas ??= {}; l.work ??= {};
    return fn(l);
  });

  const allItems = (l) => [...l.baseline, ...l.practice, ...l.tests.flatMap((t) => t.items)];
  /** Items of the part in progress; the open one is the first without a "next" pressed. */
  function part(l) { return l.phase === "baseline" ? l.baseline : l.phase === "practice" ? l.practice : l.phase === "test" ? l.tests.at(-1).items : []; }
  const currentOf = (l) => part(l).find((i) => !i.closed) ?? null;
  /** No feedback until the end: these two parts measure. */
  const measuring = (l) => l.phase === "baseline" || l.phase === "test";
  const ideaPassed = (l, idea) => l.phase === "passed" ? l.ideas[idea]?.passedAt ?? l.passedAt : l.ideas[idea]?.passedAt ?? null;
  const pendingIdeas = (d, l) => d.ideas.filter((idea) => !ideaPassed(l, idea));

  function makeItems(d, l, specs) {
    const random = seededRandom(seed());
    return d.pick(specs, { items: allItems(l), random }).map((core, n) => ({
      id: randomUUID(), family: specs[n].family, help: specs[n].help, ...core,
      answer: null, hint: 0, hintsUsed: 0, mistakes: [], result: null, reason: null, startedAt: iso(), finishedAt: null, closed: false,
    }));
  }
  function shuffled(list) { const random = seededRandom(seed()); return list.map((x) => [random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x); }

  /* ---------- What the coach and "Hoy" need ---------- */

  const testReady = (l) => l.phase === "waiting" && now() >= Date.parse(l.testDueAt);
  const workedToday = (l) => l.work[today()] ?? 0;
  /** A day's part is over after about PART_MINUTES of work, or when the lesson has nothing more to ask today. */
  const doneToday = (l) => workedToday(l) > 0 && l.phase !== "test" && !testReady(l) && (workedToday(l) >= PART_MINUTES || !IN_PROGRESS.includes(l.phase));
  function minutesLeft(d, l) {
    const { step, exercise } = d.rules.minutes; const open = part(l).filter((i) => !i.closed).length;
    if (testReady(l)) return pendingIdeas(d, l).length * LESSON_BASE.perIdea * exercise;
    if (l.phase === "test") return open * exercise;
    if (l.phase === "practice") return open * exercise;
    if (l.phase === "learn") return (d.learnSteps - l.learnStep) * step + d.practice.length * exercise;
    if (l.phase === "baseline") return open * exercise + d.learnSteps * step + d.practice.length * exercise;
    if (l.phase === "start") return (d.ideas.length + d.practice.length) * exercise + d.learnSteps * step;
    return 0;
  }
  const summary = (d, l) => ({
    id: d.id, phase: l.phase, testDueAt: l.testDueAt, testReady: testReady(l), passedAt: l.passedAt,
    ideas: d.ideas.map((id) => ({ id, passedAt: ideaPassed(l, id) })),
    minutesLeft: Math.round(minutesLeft(d, l)), workedToday: Math.round(workedToday(l)), doneToday: doneToday(l),
  });
  const overview = () => ({ lessons: [...defs.values()].map((d) => summary(d, read(d))) });
  const spend = (l, minutes) => {
    l.work[today()] = (l.work[today()] ?? 0) + minutes;
    l.work = Object.fromEntries(Object.entries(l.work).sort().slice(-WORK_DAYS));
  };

  /* ---------- The lesson as the page shows it ---------- */

  /** `open` items being measured say nothing about the answer. */
  function itemDto(d, i, { reveal }) {
    const needsAnswer = !i.result && d.needsAnswer(i);
    const base = { id: i.id, help: i.help, needsAnswer, finished: Boolean(i.result), hint: i.hint, hintsUsed: i.hintsUsed, startFen: i.startFen, ...d.show(i, { needsAnswer }) };
    if (needsAnswer || (!reveal && i.result)) return base;
    Object.assign(base, d.showAnswered(i));
    if (reveal) Object.assign(base, { result: i.result, reason: i.reason, family: i.family, mistakes: i.mistakes.length, mistake: i.result === "failed" ? i.mistakes.at(-1) ?? null : null, ...d.explain(i) });
    return base;
  }
  const score = (items) => ({ solved: items.filter((i) => i.result === "solved").length, total: items.length });
  const byIdea = (d, items) => d.ideas.map((id) => ({ id, ...score(items.filter((i) => i.family === id)) })).filter((x) => x.total);
  // Two of three. Written as a share so that a test begun with fewer positions per idea is still judged fairly.
  const enough = ({ solved, total }) => solved * LESSON_BASE.perIdea >= total * LESSON_BASE.passPerIdea;

  function view(id) {
    const d = definition(id);
    const l = read(d); const current = currentOf(l); const items = part(l); const quiet = measuring(l);
    const lastTest = l.tests.at(-1); const finishedTest = lastTest?.finishedAt ? lastTest : null;
    const before = l.phase === "start" || l.phase === "baseline" ? null : l.baseline;
    return {
      ...summary(d, l), rules: { ...LESSON_BASE, ...d.rules, testTotal: pendingIdeas(d, l).length * LESSON_BASE.perIdea }, learnStep: l.learnStep, startedAt: l.startedAt, practisedAt: l.practisedAt,
      progress: items.length ? { index: current ? items.indexOf(current) : items.length, total: items.length, marks: items.map((i) => (!i.closed ? null : quiet ? "done" : i.result)) } : null,
      item: current && itemDto(d, current, { reveal: !quiet }),
      baseline: before && { ...score(before), ideas: byIdea(d, before) },
      // Results come out once the test is over, never in the middle.
      test: finishedTest && l.phase !== "test" ? {
        ...score(finishedTest.items), passed: finishedTest.passed, finishedAt: finishedTest.finishedAt, days: finishedTest.days,
        ideas: byIdea(d, finishedTest.items).map((x) => ({ ...x, passed: enough(x) })), items: finishedTest.items.map((i) => itemDto(d, i, { reveal: true })),
      } : null,
      attempts: l.tests.filter((t) => t.finishedAt).length,
    };
  }

  /* ---------- Going through it ---------- */

  function start(id) {
    const d = definition(id);
    if (read(d).phase !== "start") return view(id);
    mutate(d, (l) => { l.startedAt = iso(); l.baseline = makeItems(d, l, shuffled(d.ideas).map((family) => ({ family, help: "none", measure: true }))); l.phase = "baseline"; });
    record("lesson_started", { lesson: id });
    prepare(d); return view(id);
  }

  /** Teaching steps can be revisited; reaching the end opens the practice. */
  function step(id, value) {
    const d = definition(id); const l = read(d);
    if (l.phase !== "learn") return view(id);
    if (!Number.isInteger(value) || value < 0 || value > d.learnSteps || value > l.learnStep + 1) throw new Error("invalid_request");
    mutate(d, (x) => {
      if (value > x.learnStep) { x.learnStep = value; spend(x, d.rules.minutes.step); }
      if (x.learnStep >= d.learnSteps) { x.practice = makeItems(d, x, d.practice); x.phase = "practice"; }
    });
    prepare(d); return view(id);
  }

  function open(d, itemId) {
    const i = currentOf(read(d));
    if (!i || i.id !== itemId) throw new Error("item_not_open");
    if (i.result) throw new Error("item_finished");
    return i;
  }
  const change = (d, fn) => mutate(d, (l) => fn(currentOf(l), l));
  const settle = (i, result, reason) => { i.result = result; i.reason = reason; i.finishedAt = iso(); };
  /** Some exercises begin with the opponent's move, once the player may start. */
  function prepare(d) {
    const i = currentOf(read(d));
    if (i && !i.result && d.prepare) change(d, (x) => d.prepare(x));
  }

  /** The question before moving. A wrong answer ends an item without help; with help it is corrected and played. */
  function answer(id, itemId, value) {
    const d = definition(id); const i = open(d, itemId);
    if (!d.needsAnswer(i) || !d.validAnswer(value)) throw new Error("invalid_request");
    const right = d.isRight(i, value);
    change(d, (x) => {
      x.answer = value;
      if (!right) { x.wrongAnswer = true; if (x.help === "none") settle(x, "failed", "wrong_answer"); }
      if (!x.result && d.endsWithAnswer?.(x)) settle(x, "solved", right ? "answered" : "corrected");
    });
    prepare(d);
    return measuring(read(d)) ? { lesson: view(id) } : { right, lesson: view(id) };
  }

  function move(id, itemId, uci) {
    const d = definition(id); const i = open(d, itemId);
    if (d.needsAnswer(i)) throw new Error("answer_first");
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error("invalid_move");
    const played = d.play(i, uci);
    change(d, (x) => {
      if (played.mistake) { x.mistakes.push(played.mistake); if (x.help === "none") settle(x, "failed", played.mistake.reason); return; }
      Object.assign(x, played.changes, { hint: 0 });
      if (played.done) settle(x, "solved", played.done);
    });
    return measuring(read(d)) || !played.mistake ? { lesson: view(id) } : { mistake: played.mistake, lesson: view(id) };
  }

  function hint(id, itemId) {
    const d = definition(id); const i = open(d, itemId);
    if (i.help !== "ask" || i.hint >= d.maxHint(i)) throw new Error("no_hints");
    change(d, (x) => { x.hint = d.nextHint?.(x) ?? x.hint + 1; x.hintsUsed += 1; });
    return view(id);
  }

  /** "I don't know": counts as not solved, which is what a measurement needs to hear. */
  function giveUp(id, itemId) {
    const d = definition(id);
    if (open(d, itemId).help !== "none") throw new Error("invalid_request");
    change(d, (x) => settle(x, "failed", "gave_up"));
    return view(id);
  }

  const again = (families) => families.flatMap((family) => [{ family, help: "ask" }, { family, help: "none" }]);

  /** Leaves a finished item. An unaided one that failed comes back twice, new both times: with hints, then without. */
  function next(id, itemId) {
    const d = definition(id); const l = read(d); const i = currentOf(l);
    if (!i || i.id !== itemId) return view(id);
    if (!i.result) throw new Error("item_open");
    mutate(d, (x) => {
      const it = currentOf(x); it.closed = true; spend(x, d.rules.minutes.exercise);
      if (x.phase === "practice" && it.help === "none" && it.result === "failed") x.practice.push(...makeItems(d, x, again([it.family])));
      if (currentOf(x)) return;
      if (x.phase === "baseline") x.phase = "learn";
      else if (x.phase === "practice") { x.phase = "waiting"; x.practisedAt = iso(); x.testDueAt = iso(now() + LESSON_BASE.testAfterDays * DAY_MS); }
      else finishTest(d, x);
    });
    const after = read(d);
    if (l.phase !== after.phase) record("lesson_phase", { lesson: id, phase: after.phase });
    prepare(d); return view(id);
  }

  /** Every idea is judged alone. The ones passed stay passed; only the others go back to practice and to a new test. */
  function finishTest(d, l) {
    const t = l.tests.at(-1); t.finishedAt = iso();
    for (const x of byIdea(d, t.items)) if (enough(x)) l.ideas[x.id] = { passedAt: t.finishedAt };
    const left = pendingIdeas(d, l); t.passed = !left.length;
    if (t.passed) { l.phase = "passed"; l.passedAt = t.finishedAt; return; }
    l.practice.push(...makeItems(d, l, again(left)));
    l.phase = "practice";
  }

  function startTest(id) {
    const d = definition(id); const l = read(d);
    if (l.phase === "test") return view(id);
    if (l.phase !== "waiting") throw new Error("test_not_open");
    if (!testReady(l)) throw new Error("test_too_soon");
    mutate(d, (x) => {
      const specs = pendingIdeas(d, x).flatMap((family) => Array.from({ length: LESSON_BASE.perIdea }, (_, n) => ({ family, help: "none", measure: true, n })));
      x.tests.push({ startedAt: iso(), finishedAt: null, passed: null, days: Math.floor((now() - Date.parse(x.practisedAt)) / DAY_MS), items: makeItems(d, x, shuffled(specs)) });
      x.phase = "test";
    });
    prepare(d); return view(id);
  }

  return { overview, view, start, step, answer, move, hint, giveUp, next, startTest };
}
