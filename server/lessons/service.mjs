/**
 * Complete lessons (first one: king and pawn against king). One lesson goes through
 *   start → baseline (3 positions, no feedback) → learn → practice (full help, help on request, none)
 *   → waiting (7 days) → test (6 new positions, no help) → passed, or back to practice on what failed.
 * State lives in the daily store under `lessons`. Results come from an exact solver, so Stockfish is not needed.
 * It never writes pattern mastery, transfer cohorts, the ledger or the player's level.
 */
import { randomInt, randomUUID } from "node:crypto";
import { Chess } from "chess.js";
import { DAY_MS } from "../../shared/daily/srs.js";
import { probe, readKpk } from "../../shared/lessons/kpk.js";
import { CONTRAST_BASE, LEARN_STEPS } from "../../shared/lessons/opposition-content.js";
import {
  FAMILIES, LESSON_RULES, hintIdea, keySquares, lessonKey, opponentMove, pickPosition, playMove, resultReason, seededRandom,
} from "../../shared/lessons/opposition.js";

const PRACTICE = [
  { family: "attack", help: "full", turn: "first" }, { family: "hold", help: "full", turn: "first" },
  { family: "attack", help: "ask" }, { family: "rook", help: "ask" }, { family: "hold", help: "ask" },
  { family: "hold", help: "none" }, { family: "attack", help: "none" }, { family: "rook", help: "none" },
];
const BASELINE = ["attack", "hold", "rook"];
const TEST = ["attack", "attack", "attack", "hold", "hold", "rook"];

export function createLessonService({ store, now = () => Date.now(), seed = () => randomInt(1, 2 ** 31), record = () => {} }) {
  const ID = LESSON_RULES.id;
  const iso = (t = now()) => new Date(t).toISOString();
  const initial = () => ({ version: LESSON_RULES.version, phase: "start", learnStep: 0, baseline: [], practice: [], tests: [], startedAt: null, practisedAt: null, testDueAt: null, passedAt: null });
  const read = () => store.read().lessons?.[ID] ?? initial();
  const mutate = (fn) => store.mutate((s) => { s.lessons ??= {}; s.lessons[ID] ??= initial(); return fn(s.lessons[ID]); });
  const check = (id) => { if (id !== ID) throw new Error("lesson_not_found"); };

  const allItems = (l) => [...l.baseline, ...l.practice, ...l.tests.flatMap((t) => t.items)];
  /** Items of the part in progress; the open one is the first without a "next" pressed. */
  function part(l) { return l.phase === "baseline" ? l.baseline : l.phase === "practice" ? l.practice : l.phase === "test" ? l.tests.at(-1).items : []; }
  const currentOf = (l) => part(l).find((i) => !i.closed) ?? null;
  /** No feedback until the end: these two parts measure. */
  const measuring = (l) => l.phase === "baseline" || l.phase === "test";

  /** Positions already met: every one the player had to answer, and the ones in the teaching part. */
  function usedKeys(l) {
    const taught = [CONTRAST_BASE, ...LEARN_STEPS.flatMap((s) => {
      if (!s.moves) return s.fen ? [s.fen] : [];
      const c = new Chess(s.fen); return [s.fen, ...s.moves.map((u) => { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return c.fen(); })];
    })];
    return new Set([...taught, ...allItems(l).flatMap((i) => i.history)].map(lessonKey).filter(Boolean));
  }

  function makeItems(l, specs, { colors = false } = {}) {
    const random = seededRandom(seed()); const used = usedKeys(l); const pawns = new Set();
    return specs.map((spec) => {
      const { fen, pawn } = pickPosition(spec.family, { used, pawns, random, turn: spec.turn ?? "any", colors: colors || spec.help === "none" });
      used.add(lessonKey(fen)); pawns.add(pawn);
      const { strong } = readKpk(fen); const target = FAMILIES[spec.family];
      return { id: randomUUID(), family: spec.family, help: spec.help, target, strong, learner: target === "win" ? strong : strong === "w" ? "b" : "w",
        startFen: fen, fen, moves: [], history: [fen], answer: null, hint: 0, hintsUsed: 0, mistakes: [], result: null, reason: null, startedAt: iso(), finishedAt: null, closed: false };
    });
  }
  function shuffled(list) { const random = seededRandom(seed()); return list.map((x) => [random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x); }

  const testReady = (l) => l.phase === "waiting" && now() >= Date.parse(l.testDueAt);
  const summary = (l) => ({ id: ID, phase: l.phase, testDueAt: l.testDueAt, testReady: testReady(l), passedAt: l.passedAt });
  const overview = () => ({ lessons: [summary(read())] });

  const lastMoveOf = (i) => { const u = i.moves.at(-1); return u ? { from: u.slice(0, 2), to: u.slice(2, 4) } : null; };
  const sans = (i) => { const c = new Chess(i.startFen); return i.moves.map((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); };

  /** `open` items being measured say nothing about the answer. */
  function itemDto(i, { reveal }) {
    const strong = i.strong === "w" ? "white" : "black"; const learner = i.learner === "w" ? "white" : "black";
    const needsAnswer = i.help !== "full" && !i.answer && !i.result;
    const dto = { id: i.id, help: i.help, strong, fen: i.fen, startFen: i.startFen, turn: new Chess(i.fen).turn() === "w" ? "white" : "black", needsAnswer,
      lastMove: lastMoveOf(i), movesSan: sans(i), finished: Boolean(i.result), hint: i.hint, hintsUsed: i.hintsUsed, orientation: "white" };
    if (needsAnswer) return dto;
    if (!reveal && i.result) return dto;
    Object.assign(dto, { target: i.target, learner, orientation: learner, answer: i.answer, ownMoves: ownMoves(i), holdMoves: LESSON_RULES.holdMoves });
    if (i.help === "full") Object.assign(dto, { keySquares: keySquares(i.fen), idea: i.result ? null : hintIdea(i.fen).idea });
    else if (i.hint) Object.assign(dto, hintDto(i));
    if (reveal) Object.assign(dto, { result: i.result, reason: i.reason, family: i.family, why: resultReason(i.startFen), mistakes: i.mistakes.length, mistake: i.result === "failed" ? i.mistakes.at(-1) ?? null : null, startKeySquares: i.result ? keySquares(i.startFen) : undefined });
    return dto;
  }
  const ownMoves = (i) => { let n = 0; const first = new Chess(i.startFen).turn(); i.moves.forEach((_, k) => { if ((k % 2 === 0) === (first === i.learner)) n++; }); return n; };
  /** Four steps: where to look, the squares, the idea, the move. */
  function hintDto(i) {
    const h = i.result ? null : hintIdea(i.fen);
    return { hintSquares: i.hint >= 2 ? keySquares(i.fen) : [], idea: h && i.hint >= 3 ? h.idea : null, arrow: h && i.hint >= 4 ? { from: h.uci.slice(0, 2), to: h.uci.slice(2, 4) } : null };
  }

  function view(id) {
    check(id);
    const l = read(); const current = currentOf(l); const items = part(l); const quiet = measuring(l);
    const lastTest = l.tests.at(-1); const finishedTest = lastTest?.finishedAt ? lastTest : null;
    return {
      ...summary(l), rules: LESSON_RULES, learnStep: l.learnStep, startedAt: l.startedAt, practisedAt: l.practisedAt,
      progress: items.length ? { index: current ? items.indexOf(current) : items.length, total: items.length, marks: items.map((i) => (!i.closed ? null : quiet ? "done" : i.result)) } : null,
      item: current && itemDto(current, { reveal: !quiet }),
      baseline: l.phase === "start" || l.phase === "baseline" ? null : score(l.baseline),
      // Results come out once the test is over, never in the middle.
      test: finishedTest && l.phase !== "test" ? { ...score(finishedTest.items), passed: finishedTest.passed, finishedAt: finishedTest.finishedAt, days: finishedTest.days, items: finishedTest.items.map((i) => itemDto(i, { reveal: true })) } : null,
      attempts: l.tests.filter((t) => t.finishedAt).length,
    };
  }
  const score = (items) => ({ solved: items.filter((i) => i.result === "solved").length, total: items.length });

  function start(id) {
    check(id);
    if (read().phase !== "start") return view(id);
    mutate((l) => { l.startedAt = iso(); l.baseline = makeItems(l, shuffled(BASELINE).map((family) => ({ family, help: "none" })), { colors: true }); l.phase = "baseline"; });
    record("lesson_started", { lesson: ID });
    prepare(); return view(id);
  }

  /** Teaching steps can be revisited; reaching the end opens the practice. */
  function step(id, value) {
    check(id);
    const l = read();
    if (l.phase !== "learn") return view(id);
    if (!Number.isInteger(value) || value < 0 || value > LEARN_STEPS.length) throw new Error("invalid_request");
    if (value > l.learnStep + 1) throw new Error("invalid_request");
    mutate((x) => { x.learnStep = Math.max(x.learnStep, value); if (x.learnStep >= LEARN_STEPS.length) { x.practice = makeItems(x, PRACTICE); x.phase = "practice"; } });
    prepare(); return view(id);
  }

  function open(itemId) {
    const l = read(); const i = currentOf(l);
    if (!i || i.id !== itemId) throw new Error("item_not_open");
    if (i.result) throw new Error("item_finished");
    return i;
  }
  const change = (fn) => mutate((l) => fn(currentOf(l), l));
  function settle(i, result, reason) { i.result = result; i.reason = reason; i.finishedAt = iso(); }

  /** When the opponent is to move first, it does so as soon as the player may start. */
  function prepare() {
    const i = currentOf(read());
    if (!i || i.result || i.moves.length || (i.help !== "full" && !i.answer) || new Chess(i.fen).turn() === i.learner) return null;
    const uci = opponentMove(i.fen, i.history);
    change((x) => { const c = new Chess(x.fen); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); x.fen = c.fen(); x.moves.push(uci); x.history.push(x.fen); });
    return uci;
  }

  /** "Win or draw?" before moving. A wrong answer ends an item without help; with help it is corrected and played. */
  function answer(id, itemId, value) {
    check(id);
    const i = open(itemId);
    if (!["win", "draw"].includes(value) || i.help === "full" || i.answer) throw new Error("invalid_request");
    const right = probe(i.startFen, i.strong).result === value;
    change((x) => { x.answer = value; if (!right) { x.wrongAnswer = true; if (x.help === "none") settle(x, "failed", "wrong_answer"); } });
    prepare();
    return measuring(read()) ? { lesson: view(id) } : { right, lesson: view(id) };
  }

  function move(id, itemId, uci) {
    check(id);
    const i = open(itemId);
    if (i.help !== "full" && !i.answer) throw new Error("answer_first");
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error("invalid_move");
    const played = playMove({ fen: i.fen, uci, history: i.history, target: i.target });
    if (played.mistake) {
      change((x) => { x.mistakes.push({ fen: x.fen, ...played.mistake }); if (x.help === "none") settle(x, "failed", played.mistake.reason); });
      return measuring(read()) ? { lesson: view(id) } : { mistake: played.mistake, lesson: view(id) };
    }
    change((x) => {
      x.moves.push(uci, ...(played.replyUci ? [played.replyUci] : [])); x.fen = played.fen; x.history.push(played.fen); x.hint = 0;
      const held = x.target === "draw" && ownMoves(x) >= LESSON_RULES.holdMoves;
      if (played.done || held) settle(x, "solved", played.done ?? "held");
    });
    return { lesson: view(id) };
  }

  function hint(id, itemId) {
    check(id);
    const i = open(itemId);
    if (i.help !== "ask" || !i.answer) throw new Error("no_hints");
    change((x) => { x.hint = Math.min(LESSON_RULES.maxHint, x.hint + 1); x.hintsUsed = Math.max(x.hintsUsed, x.hint); });
    return view(id);
  }

  /** "I don't know": counts as not solved, which is what a measurement needs to hear. */
  function giveUp(id, itemId) {
    check(id);
    const i = open(itemId);
    if (i.help !== "none") throw new Error("invalid_request");
    change((x) => settle(x, "failed", "gave_up"));
    return view(id);
  }

  /** Leaves a finished item. An unaided one that failed comes back twice, new both times: with hints, then without. */
  function next(id, itemId) {
    check(id);
    const l = read(); const i = currentOf(l);
    if (!i || i.id !== itemId) return view(id);
    if (!i.result) throw new Error("item_open");
    mutate((x) => {
      const it = currentOf(x); it.closed = true;
      if (x.phase === "practice" && it.help === "none" && it.result === "failed") x.practice.push(...makeItems(x, again([it.family])));
      if (currentOf(x)) return;
      if (x.phase === "baseline") x.phase = "learn";
      else if (x.phase === "practice") rest(x);
      else finishTest(x);
    });
    const after = read();
    if (l.phase !== after.phase) record("lesson_phase", { lesson: ID, phase: after.phase });
    prepare(); return view(id);
  }
  const again = (families) => families.flatMap((family) => [{ family, help: "ask" }, { family, help: "none" }]);
  function rest(l) { l.phase = "waiting"; l.practisedAt = iso(); l.testDueAt = iso(now() + LESSON_RULES.testAfterDays * DAY_MS); }

  function finishTest(l) {
    const t = l.tests.at(-1);
    t.finishedAt = iso(); t.passed = score(t.items).solved >= LESSON_RULES.testPass;
    if (t.passed) { l.phase = "passed"; l.passedAt = t.finishedAt; return; }
    l.practice.push(...makeItems(l, again([...new Set(t.items.filter((i) => i.result === "failed").map((i) => i.family))])));
    l.phase = "practice";
  }

  function startTest(id) {
    check(id);
    const l = read();
    if (l.phase === "test") return view(id);
    if (l.phase !== "waiting") throw new Error("test_not_open");
    if (!testReady(l)) throw new Error("test_too_soon");
    mutate((x) => {
      x.tests.push({ startedAt: iso(), finishedAt: null, passed: null, days: Math.floor((now() - Date.parse(x.practisedAt)) / DAY_MS),
        items: makeItems(x, shuffled(TEST).map((family) => ({ family, help: "none" })), { colors: true }) });
      x.phase = "test";
    });
    prepare(); return view(id);
  }

  return { overview, view, start, step, answer, move, hint, giveUp, next, startTest };
}
