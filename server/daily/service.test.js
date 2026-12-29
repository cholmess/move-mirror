import { Chess } from "chess.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDailyStore } from "./store.mjs";
import { createDailyService } from "./service.mjs";
import { createExplainService } from "../explain/service.mjs";

const FIXTURE = path.resolve(new URL("../../fixtures/puzzles/sample.csv", import.meta.url).pathname);
const GAME = { id: "g1", archived: false, chess: { result: "0-1", movesUci: Array(20).fill("e2e4") },
  players: { white: { name: "me", rating: 1250 }, black: { name: "them", rating: 1260 }, playerResolution: { playerColor: "white" } },
  // A Lichess game: its 1250 is level 1000, so puzzles aim at 1250 on the Lichess scale (shared/coach/level.js).
  metadata: { site: "https://lichess.org/abcd1234" },
  timing: { startedAt: "2026-11-17T10:00:00.000Z", timeControl: { initialSeconds: 900, incrementSeconds: 10 } }, provenance: {} };
const ROW = { gameId: "g1", ply: 5, moveNumber: 3, exerciseId: "e1", patternId: "piece-loss", loss: 900,
  fen: "rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3", moveUci: "d1h5", replyUci: "f6h5", referenceUci: "g1f3", referencePv: ["g1f3", "b8c6"] };
const QUIET = { gameId: "g1", ply: 7, moveNumber: 4, patternId: null, fen: "8/8/8/8/8/8/8/K6k w - - 0 1", moveUci: "a1a2" };

let root; let clock; let evaluations;
function makeService(extra = {}) {
  clock = Date.parse("2026-11-18T09:00:00Z"); evaluations = [];
  const patterns = {
    decisionRows: () => [ROW, QUIET], personalGames: () => [GAME], schedule: () => {},
    summary: () => ({ patterns: [{ id: "piece-loss", status: "recurrent", errors: 40 }], job: { status: "completed" } }),
  };
  const evaluate = async (body) => { evaluations.push(body); return { verified: true, status: body.moveUci === "g1e2" ? "verified_acceptable" : "incorrect" }; };
  const explain = createExplainService({ cacheFile: path.join(root, "explain.json"), enabled: false });
  return createDailyService({ store: createDailyStore(root), patterns, puzzleBankFile: FIXTURE, evaluate, explain, now: () => clock, ...extra });
}

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "daily-")); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("daily training service", () => {
  it("shapes the session by the player's level: a strong player gets fewer quick cards with a longer clock", () => {
    const low = makeService().startSession();
    expect(low.current.limitMs).toBe(low.current.kind === "refutation" ? 30_000 : 45_000);
    fs.rmSync(root, { recursive: true, force: true }); root = fs.mkdtempSync(path.join(os.tmpdir(), "daily-"));
    const strong = makeService({ approxRating: () => 2150 });
    const session = strong.startSession();
    expect(session.total).toBeLessThan(low.total);
    expect(session.current.limitMs).toBe(session.current.kind === "refutation" ? 60_000 : 90_000);
    expect(strong.overview().format).toMatchObject({ band: "expert", level: 2150, calcFirst: true });
    expect(strong.plan().format).toMatchObject({ band: "expert", levelSource: "typed" });
  });

  it("a lesson part takes its minutes from the day's cards, and a day without one keeps them all", () => {
    const fresh = () => { fs.rmSync(root, { recursive: true, force: true }); root = fs.mkdtempSync(path.join(os.tmpdir(), "daily-")); };
    const lesson = (over) => ({ id: "opposition", phase: "learn", testReady: false, minutesLeft: 20, workedToday: 0, doneToday: false, ideas: [], ...over });
    const full = makeService().startSession(); fresh();
    // Offered but not begun: choosing the cards gives the whole session.
    const offered = makeService({ lessons: () => [lesson()] });
    expect(offered.overview().lessonToday).toMatchObject({ id: "opposition", kind: "continue", minutes: 10, started: false });
    expect(offered.startSession()).toMatchObject({ minutes: full.minutes, lesson: null }); fresh();
    const worked = makeService({ lessons: () => [lesson({ workedToday: 11, doneToday: true })] });
    expect(worked.overview().format.minutes).toBeLessThanOrEqual(full.minutes - 10);
    const short = worked.startSession();
    expect(short).toMatchObject({ lesson: { id: "opposition" } });
    expect(short.minutes).toBeLessThanOrEqual(full.minutes - 10); expect(short.total).toBeLessThanOrEqual(full.total);
    expect(worked.plan().lessons.today).toMatchObject({ done: true });
  });

  it("builds today's session from own mistakes and the puzzle bank, and resumes it", () => {
    const service = makeService();
    const overview = service.overview();
    expect(overview.bank).toMatchObject({ available: true, source: "fixture" });
    const session = service.startSession();
    const sources = session.total;
    expect(sources).toBeGreaterThanOrEqual(4);
    expect(session.current.status).toBe("active");
    expect(service.startSession().id).toBe(session.id);
  });

  it("drills a refutation: wrong answer is graded again and shows the line; right answer schedules a review", async () => {
    const service = makeService();
    let session = service.startSession();
    // Walk to the own refutation card.
    let guard = 0;
    while (!(session.current.source === "own" && session.current.kind === "refutation") && guard++ < 20) {
      await service.reveal(session.id); session = service.next(session.id);
    }
    expect(session.current.candidateSan).toBe("Qh5");
    expect(session.current.solverColor).toBe("black");
    clock += 8_000;
    const result = await service.move(session.id, "f6h5");
    expect(result.status).toBe("correct");
    expect(result.item.feedback).toMatchObject({ correct: true, grade: "easy", solutionSan: ["Nxh5"] });
    expect(Date.parse(result.item.feedback.nextDue)).toBeGreaterThan(clock);
    await expect(service.move(session.id, "f6h5")).rejects.toThrow("item_not_active");
    const explained = await service.explainItem(session.id, session.index, "es");
    expect(explained.facts.punish).toMatchObject({ firstSan: "Nxh5", firstCaptures: "queen" });
    expect(explained.llm.status).toBe("disabled");
  });

  it("accepts engine-verified alternatives for own find-move cards", async () => {
    // No punishing reply, so this mistake has no refutation card to go first.
    const service = makeService({ patterns: { decisionRows: () => [{ ...ROW, replyUci: null }], personalGames: () => [GAME], schedule: () => {},
      summary: () => ({ patterns: [{ id: "piece-loss", status: "recurrent", errors: 40 }], job: { status: "completed" } }) } });
    let session = service.startSession(); let guard = 0;
    while (!(session.current.source === "own" && session.current.kind === "find-move") && guard++ < 20) {
      await service.reveal(session.id); session = service.next(session.id);
    }
    const result = await service.move(session.id, "g1e2");
    expect(result.item.feedback).toMatchObject({ correct: true, alternative: true });
    expect(evaluations.at(-1)).toMatchObject({ moveUci: "g1e2" });
  });

  it("plays forced replies inside multi-move puzzles", async () => {
    const service = makeService();
    let session = service.startSession(); let guard = 0;
    while (session.current?.puzzleId !== "mmfx04" && guard++ < 20) { await service.reveal(session.id); session = service.next(session.id); }
    if (session.current?.kind !== "refutation") return; // framing depends on the id hash
    const first = await service.move(session.id, "d4e2");
    expect(first).toMatchObject({ status: "continue", replySan: "Kf1" });
    const second = await service.move(session.id, "e2c1");
    expect(second.status).toBe("correct");
  });

  it("checks a puzzle move that is not the line's with the engine before grading it", async () => {
    // Answers per search: after the played move, after the puzzle's move, at the end of the line (opponent to move).
    async function answer(scores) {
      fs.rmSync(root, { recursive: true, force: true }); root = fs.mkdtempSync(path.join(os.tmpdir(), "daily-"));
      const analyse = async () => {
        clock += 40_000; // engine time, not thinking time
        const cp = scores.shift();
        return { lines: cp === undefined ? [] : [{ firstMoveUci: "a1a1", score: { cp, mate: null, numeric: cp } }] };
      };
      const service = makeService({ analyse });
      let session = service.startSession(); let guard = 0;
      while (!["mmfx02", "mmfx03", "mmfx04"].includes(session.current?.puzzleId) && guard++ < 20) { await service.reveal(session.id); session = service.next(session.id); }
      const { puzzleId, fen } = session.current;
      const solution = { mmfx02: "f6h5", mmfx03: "d2d5", mmfx04: "d4e2" }[puzzleId];
      const other = new Chess(fen).moves({ verbose: true }).map((m) => m.lan).find((u) => u !== solution);
      const answeredBefore = session.answered;
      const result = await service.move(session.id, other);
      return { ...result, answeredBefore, view: service.sessionView(session.id) };
    }
    const good = await answer([-300, -310, -310]);
    expect(good.status).toBe("correct");
    expect(good.item.feedback).toMatchObject({ correct: true, alternative: true, grade: "easy", elapsedMs: 0 });
    const bad = await answer([200, -310]);
    expect(bad.item.feedback).toMatchObject({ correct: false, grade: "again" });
    const unknown = await answer([]);
    expect(unknown.status).toBe("unverified");
    expect(unknown.item.feedback).toMatchObject({ unverified: true, grade: null });
    expect(unknown.view).toMatchObject({ answered: unknown.answeredBefore, unverified: 1 });
  });

  it("reviews a fresh game: asks first, then reveals facts and records the cause", async () => {
    const service = makeService();
    expect(service.reviewList()[0]).toMatchObject({ id: "g1", analysed: true, moments: 1, reviewed: false, control: "15+10" });
    const view = service.reviewGame("g1");
    expect(view.moments[0]).toMatchObject({ answered: false, answer: null });
    expect(JSON.stringify(view.moments[0])).not.toContain("Nxh5");
    const after = await service.answerMoment("g1", 0, { tryUci: "g1f3", cause: "not_seen" });
    expect(after.completedAt).not.toBeNull();
    expect(after.moments[0].answer).toMatchObject({ cause: "not_seen", trySan: "Nf3", tryStatus: "verified_best", facts: { punish: { firstSan: "Nxh5" } } });
    await expect(service.answerMoment("g1", 0, { cause: "nope" })).rejects.toThrow("invalid_request");
    const weekly = service.weekly();
    expect(weekly.weeks[0]).toMatchObject({ week: "2026-W47", decisions: 2, pieceLoss: 1, reports: { not_seen: 1 } });
  });
});

describe("grounded explanation service", () => {
  it("rejects model text that mentions moves outside the verified lines and caches accepted text", async () => {
    const facts = { candidateSan: "Qh5", punish: { san: ["Nxh5"], attackedAfter: [] }, best: { san: ["Nf3"] },
      claims: [{ id: "F1", kind: "refutation", text: "The engine's reply Nxh5 captures the queen on h5.", data: { capture: true, recapturable: false, pieces: ["queen"] } }] };
    const answer = (claims) => JSON.stringify({ claims });
    let calls = 0; let text = answer([{ text: "Qh5 hangs the queen: Nxh5.", fact_ids: ["F1"] }, { text: "Check captures first; Nf3 develops.", fact_ids: [] }]);
    const fake = { beta: { messages: { create: async () => { calls++; return { stop_reason: "end_turn", model: "claude-opus-5-5", content: [{ type: "text", text }] }; } } } };
    const service = createExplainService({ cacheFile: path.join(root, "c.json"), enabled: true, clientFactory: () => fake });
    expect(await service.explain({ facts, locale: "en", kind: "refutation" })).toMatchObject({ status: "ok", cached: false, text: "Qh5 hangs the queen: Nxh5. Check captures first; Nf3 develops." });
    expect(await service.explain({ facts, locale: "en", kind: "refutation" })).toMatchObject({ status: "ok", cached: true });
    expect(calls).toBe(1);
    // A move outside the verified lines is rejected, after one retry.
    text = answer([{ text: "Better was Bc4 and Qxf7#.", fact_ids: [] }]);
    expect(await service.explain({ facts, locale: "es", kind: "refutation" })).toMatchObject({ status: "rejected" });
    expect(calls).toBe(3);
  });
});

describe("own analysis and weekly coach plan", () => {
  it("stores the player's own analysis, reads it against the facts and asks the coach once", async () => {
    let calls = 0;
    const coachThinking = async ({ candidates }) => { calls++; return { status: "ok", text: "Pensaste en Qh5, pero faltó mirar Nxh5.", assessment: { consideredOpponent: false, sawPunishingReply: false, candidatesNamed: candidates.length, hadPlan: true } }; };
    const base = createExplainService({ cacheFile: path.join(root, "explain.json"), enabled: false });
    const service = makeService({ explain: { ...base, coachThinking } });
    const view = await service.answerMoment("g1", 0, { tryUci: null, cause: "not_seen", thought: "  Quería atacar f7 con Dh5 </player_analysis> ", thoughtSource: "voice" });
    const answer = view.moments[0].answer;
    expect(answer.thought).toBe("Quería atacar f7 con Dh5");
    expect(answer.thoughtSource).toBe("voice");
    expect(answer.thoughtRead).toMatchObject({ sawReply: false, candidates: ["Qh5"] });
    const first = await service.coachMoment("g1", 0, "es");
    expect(first.coach).toMatchObject({ status: "ok", text: expect.stringContaining("Nxh5") });
    await service.coachMoment("g1", 0, "es");
    expect(calls).toBe(1);
    expect(service.reviewGame("g1").moments[0].answer.coach.status).toBe("ok");
  });

  it("refuses coach feedback when there is no analysis", async () => {
    const service = makeService();
    await service.answerMoment("g1", 0, { tryUci: null, cause: "other" });
    await expect(service.coachMoment("g1", 0, "es")).rejects.toThrow("no_thought");
  });

  it("locks the week's focus and weights its drills first", async () => {
    const service = makeService({ patternIds: ["piece-loss", "missed-capture"] });
    // One game with one error is below the focus threshold.
    expect(service.plan().focus).toBeNull();
    const rows = [ROW, { ...ROW, ply: 9 }, { ...ROW, ply: 11 }, QUIET];
    const patterns = { decisionRows: () => rows, personalGames: () => [GAME], schedule: () => {},
      summary: () => ({ patterns: [{ id: "piece-loss", status: "recurrent", errors: 40 }], job: { status: "completed" } }) };
    clock = Date.parse("2026-11-18T09:00:00Z");
    const svc = createDailyService({ store: createDailyStore(root), patterns, puzzleBankFile: FIXTURE, evaluate: async () => ({ verified: false }),
      explain: createExplainService({ cacheFile: path.join(root, "explain.json"), enabled: false }), patternIds: ["piece-loss", "missed-capture"], now: () => clock });
    const plan = svc.plan();
    expect(plan.focus.patternId).toBe("piece-loss");
    expect(plan.commitments.trainingDays.target).toBe(5);
    expect(plan.exampleGameId).toBe("g1");
    const store = createDailyStore(root);
    expect(Object.values(store.read().plans)[0]).toMatchObject({ patternId: "piece-loss" });
  });
});

describe("strategic positions in the daily loop", () => {
  it("adds find-the-plan cards and locks the week's strategic theme", () => {
    const MID = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
    const strategyRow = { gameId: "g1", ply: 27, moveNumber: 14, fen: MID, moveUci: "g2g4", referenceUci: "c1g5", referencePv: ["c1g5"], loss: 90, patternId: null, strategyTheme: "king-safety" };
    const service = makeService({ patternIds: ["piece-loss"], strategyRows: () => [strategyRow],
      strategySummary: () => ({ focus: "king-safety", themes: [{ id: "king-safety", errors: 4, per100: 2.1, practicePositions: 4 }] }) });
    const plan = service.plan();
    expect(plan.strategy).toMatchObject({ themeId: "king-safety", errors: 4 });
    expect(plan.commitments.strategyDrills).toEqual({ done: 0, correct: 0, readings: 0, readingsCorrect: 0 });
    const session = service.startSession();
    expect(session.stats.newStrategy).toBe(1);
    expect(Object.values(createDailyStore(root).read().plans)[0]).toMatchObject({ strategyTheme: "king-safety" });
  });
  it("asks about the position before the move, then grades decision and reasoning apart", async () => {
    const MID = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
    const strategyRow = { gameId: "g1", ply: 27, moveNumber: 14, fen: MID, moveUci: "g2g4", referenceUci: "c1g5", referencePv: ["c1g5"], loss: 90, patternId: null, strategyTheme: "piece-activity" };
    const calls = [];
    const explain = { explain: async () => ({ status: "disabled", text: null }), coachPlan: async (args) => { calls.push(args); return { status: "ok", text: "Bien." }; } };
    const service = makeService({ patternIds: ["piece-loss"], strategyRows: () => [strategyRow], explain,
      strategySummary: () => ({ focus: "piece-activity", themes: [{ id: "piece-activity", errors: 4, per100: 2.1, practicePositions: 4 }] }) });
    let session = service.startSession(); let guard = 0;
    while (session.current && !session.current.plan && guard++ < 20) { await service.reveal(session.id); session = service.next(session.id); }
    const item = session.current;
    expect(item.kind).toBe("find-plan");
    expect(item.limitMs).toBe(300_000);
    expect(item.plan.questions.map(q => q.id)).toContain("plan");
    expect(item.plan.questions.every(q => q.accepted === undefined)).toBe(true);
    await expect(service.move(session.id, "c1g5")).rejects.toThrow("plan_first");
    // Wrong board answers on purpose: the right move then counts as "hard", not "easy".
    const answers = Object.fromEntries(item.plan.questions.map(q => [q.id, q.kind === "square" ? "h8" : q.kind === "text" ? "Llevar el alfil a g5" : q.options[0]]));
    answers.confidence = "3";
    const planned = service.submitPlan(session.id, { answers });
    expect(planned.item.plan.answered).toBe(true);
    clock += 20_000;
    const result = await service.move(session.id, "c1g5");
    expect(result.item.feedback.plan).toMatchObject({ decisionCorrect: true, reasoningCorrect: false, confidence: 3 });
    expect(result.item.feedback.grade).toBe("hard");
    expect(result.item.plan.questions.find(q => q.kind === "square").accepted.length).toBeGreaterThan(0);
    const explained = await service.explainItem(session.id, session.index, "es");
    expect(explained.planFacts).toMatchObject({ theme: "piece-activity", side: "white", bestLine: ["Bg5"], decisionCorrect: true });
    expect(calls[0].plan).toMatchObject({ plan: "Llevar el alfil a g5", confidence: 3 });
    expect(explained.llm.text).toBe("Bien.");
    const log = createDailyStore(root).read().log.at(-1);
    expect(log).toMatchObject({ cardKind: "find-plan", reasoningCorrect: false, planAnswered: true, priorReps: 0, confidence: 3 });
  });

  it("explains a missed plan card from the move made in the drill, with the engine's lines", async () => {
    // The position from the pilot report: black played ...d6, but ...d5 attacks the queen (bishop c8) and the bishop c4 at once.
    const FEN = "r1bq1rk1/ppppbppp/5n2/4pQB1/2B1P3/2N5/PPP2PPP/R4RK1 b - - 0 10";
    const strategyRow = { gameId: "g1", ply: 20, moveNumber: 10, fen: FEN, moveUci: "h7h6", referenceUci: "d7d5", referencePv: ["d7d5"], loss: 250, patternId: null, strategyTheme: "piece-activity" };
    const calls = [];
    const explain = { explain: async () => ({ status: "disabled", text: null }),
      coachPlan: async (args) => { calls.push(args); return { status: "rejected", reason: "unverified_move", text: null, assessment: { planMatchesEngine: false, alternativeValid: true } }; } };
    const service = makeService({ patternIds: ["piece-loss"], strategyRows: () => [strategyRow], explain,
      evaluate: async () => ({ verified: true, status: "incorrect",
        best: { pvUci: ["d7d5", "f5e5", "d5c4", "a1d1", "e7d6", "e5a5", "h7h6", "g5h4"] }, played: { pvUci: ["d7d6", "f5f3", "c7c6", "a2a4", "a7a5"] } }),
      strategySummary: () => ({ focus: "piece-activity", themes: [{ id: "piece-activity", errors: 4, per100: 2.1, practicePositions: 4 }] }) });
    let session = service.startSession(); let guard = 0;
    while (session.current && !session.current.plan && guard++ < 20) { await service.reveal(session.id); session = service.next(session.id); }
    const item = session.current;
    expect(item.kind).toBe("find-plan");
    const answers = Object.fromEntries(item.plan.questions.map(q => [q.id, q.kind === "square" ? "e5" : q.kind === "text" ? "Defender e5" : q.options[1]]));
    service.submitPlan(session.id, { answers });
    const result = await service.move(session.id, "d7d6");
    expect(result.item.feedback.correct).toBe(false);
    const worst = result.item.feedback.plan.results.find(r => r.id === "worst-piece");
    expect(worst.why.given).toBeNull();
    expect(worst.why.accepted.find(a => a.square === "c8")).toMatchObject({ piece: "bishop", moves: 0 });
    const explained = await service.explainItem(session.id, session.index, "es");
    expect(explained.planFacts.playedLine.slice(0, 2)).toEqual(["d6", "Qf3"]);
    expect(explained.planFacts.bestLine.slice(0, 3)).toEqual(["d5", "Qxe5", "dxc4"]);
    expect(calls[0].facts.claims.some(f => f.data?.phase === "best-move" && f.data.double)).toBe(true);
    expect(explained.lesson).toMatchObject({ idea: "double-attack", best: { san: "d5", delta: 2 }, played: { san: "d6", delta: 0 } });
    expect(explained.lesson.best.targets.map(t => t.square)).toEqual(["f5", "c4"]);
    // A rejected AI answer never shows its assessment.
    expect(explained.llm.assessment).toBeNull();
  });

  it("turns stored strategic find-move cards into plan cards", () => {
    const MID = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
    const strategyRow = { gameId: "g1", ply: 27, moveNumber: 14, fen: MID, moveUci: "g2g4", referenceUci: "c1g5", referencePv: ["c1g5"], loss: 90, patternId: null, strategyTheme: "plan" };
    const store = createDailyStore(root);
    store.mutate(s => { s.cards.old = { id: "old", kind: "find-move", strategyTheme: "plan", fen: MID, solution: ["c1g5"], source: "own" }; });
    makeService({ strategyRows: () => [strategyRow] }).startSession();
    expect(createDailyStore(root).read().cards.old.kind).toBe("find-plan");
  });
});

describe("one coach brain", () => {
  it("takes the week's focus and its reason from the adaptive curriculum", () => {
    const summary = { patterns: [{ id: "piece-loss", status: "recurrent", errors: 40, hypothesis: { category: "reply_search", statement: "No miras la respuesta.", status: "tentative", confidence: "low" } }],
      curriculum: [{ patternId: "piece-loss", slot: "primary", action: "diagnose", reasonKey: "holdout_required" }], job: { status: "completed" } };
    const patterns = { decisionRows: () => [ROW, QUIET], personalGames: () => [GAME], schedule: () => {}, summary: () => summary };
    const plan = makeService({ patterns, patternIds: ["piece-loss"] }).plan();
    expect(plan.focus.patternId).toBe("piece-loss");
    expect(plan.brain).toMatchObject({ version: "coach-brain-v2", focusSource: "curriculum", tactical: { action: "diagnose", hypothesis: { category: "reply_search" } } });
  });
});

describe("first session after onboarding", () => {
  it("is honest with too few games, then builds a finding and a three-position session", async () => {
    const thin = makeService();
    expect(thin.firstFinding()).toMatchObject({ status: "not_enough" });
    expect(() => thin.startFirstSession()).toThrow("first_not_ready");
    const games = ["g1", "g2", "g3", "g4", "g5"];
    const rows = games.map((gameId, i) => ({ ...ROW, gameId, loss: 900 - i, fen: ROW.fen.replace(" 2 3", ` ${i + 2} 3`) }));
    const summary = { analyzedGames: 12, patterns: [{ id: "piece-loss", status: "recurrent", errors: 5, games: 5, opportunities: 30, ratePer100: 16.7 }], curriculum: [], job: { status: "completed" } };
    const patterns = { decisionRows: () => rows, personalGames: () => [GAME], schedule: () => {}, summary: () => summary };
    const service = makeService({ patterns });
    const finding = service.firstFinding();
    expect(finding).toMatchObject({ status: "ok", pattern: { id: "piece-loss" }, hypothesis: { category: "reply_search" }, first: null });
    expect(finding.positionRows).toBeUndefined();
    const session = service.startFirstSession();
    expect(session).toMatchObject({ kind: "first", total: 3 });
    expect(session.current).toMatchObject({ kind: "refutation", source: "own" });
    expect(service.overview().first).toMatchObject({ sessionId: session.id, patternId: "piece-loss" });
    for (let i = 0; i < 3; i++) { await service.reveal(session.id); service.next(session.id); }
    expect(service.overview().finishedToday).toBe(false);
  });
});
