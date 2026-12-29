/**
 * Daily training loop:
 *  - today's session (≈20 min): spaced repetition of own mistakes + Lichess puzzles near the player's rating,
 *    mostly framed as refutation drills (find the opponent's punishment of a candidate move);
 *  - post-game review: the 3 costliest decisions of a fresh game, with a "what did you see?" prompt before the engine;
 *  - weekly progress: pieces lost per 100 decisions, rating, training volume.
 * This domain keeps its own evidence; it never writes pattern mastery, transfer cohorts or the validation ledger.
 */
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { Chess } from "chess.js";
import { checkAlternative } from "../../shared/evaluation/alternative.js";
import { cardsFromRow, cardFromOpeningRow, cardFromContextRow, cardFromStrategyRow, cardFromPuzzle, presentCard, checkStep, describeLine, applyUci, LIMIT_MS } from "../../shared/daily/cards.js";
import { expandPuzzle, parseCsvLine, keepPuzzle } from "../../shared/daily/puzzles.js";
import { gradeAnswer, newCardState, scheduleCard } from "../../shared/daily/srs.js";
import { buildDailySession, dueCards, latestRating, SESSION_DEFAULTS } from "../../shared/daily/session.js";
import { weeklyMetrics, streakDays, controlLabel, localDay } from "../../shared/daily/metrics.js";
import { buildFacts } from "../../shared/daily/explain.js";
import { normalizeThought, readThought, namedCandidates, THOUGHT_SOURCES } from "../../shared/daily/thinking.js";
import { buildWeeklyPlan, PLAN_RULES } from "../../shared/daily/plan.js";
import { isoWeek } from "../../shared/daily/metrics.js";
import { planQuestions, checkPlanAnswers, planGrade, planLesson, CONFIDENCE } from "../../shared/strategy/socratic.js";
import { positionFacts, lineSan } from "../../shared/strategy/themes.js";
import { buildCoachBrain } from "../../shared/coach/brain.js";
import { buildFirstFinding, FIRST_RULES } from "../../shared/coach/first-finding.js";
import { gameLevel, playerLevel, puzzleTarget } from "../../shared/coach/level.js";
import { trainingFormat } from "../../shared/coach/format.js";
import { PART_MINUTES, lessonNeeds, lessonToday, lighterDay } from "../../shared/lessons/plan.js";
import { positionKey, puzzleKey } from "../../shared/positions/seen.js";
import { cycleNow, CYCLE_RULES } from "../../shared/coach/cycle.js";
import { buildClaimFacts } from "../../shared/coach/claims.js";

export const REVIEW_CAUSES = ["not_seen", "seen_misjudged", "time_pressure", "no_plan", "other"];
const ACCEPTED = new Set(["verified_best", "verified_acceptable"]);
const MAX_LOG = 20_000;
// The week's focus pattern counts this many times more when ordering new own mistakes and puzzles.
const FOCUS_WEIGHT = 3;
const isPlanCard = (card) => Boolean(card?.strategyTheme);
const clip = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) || null : null);

export function createDailyService({ store, patterns, puzzleBankFile, evaluate, analyse = null, explain, patternIds = [], syncRecent = null, lastSyncAt = () => null, autoSync = false, openingRows = null, contextRows = null, strategyRows = null, strategySummary = null, recentPositions = () => new Map(), calcWeek = null, lessons = () => [], annotations = () => [], approxRating = () => null, hasOnlineAccount = () => true, now = () => Date.now() }) {
  let bank = null;

  function loadBank() {
    if (bank) return bank;
    bank = { rows: [], available: false, source: null };
    if (!puzzleBankFile || !fs.existsSync(puzzleBankFile)) return bank;
    try {
      const raw = fs.readFileSync(puzzleBankFile, "utf8");
      const rows = puzzleBankFile.endsWith(".csv")
        ? raw.split("\n").map(parseCsvLine).filter(p => keepPuzzle(p, { minPlays: 0, minRating: 0, maxRating: 4000 }))
        : JSON.parse(raw).rows.map(expandPuzzle);
      bank = { rows, available: rows.length > 0, source: puzzleBankFile.endsWith(".csv") ? "fixture" : "lichess" };
    } catch { bank = { rows: [], available: false, source: null }; }
    return bank;
  }

  /** The player's level: typed in onboarding, otherwise from their recent rated games. */
  function levelNow() {
    let typed = null; try { typed = approxRating(); } catch { typed = null; }
    return playerLevel(patterns.personalGames().map(g => ({ startedAt: g.timing.startedAt ?? g.provenance.firstImportedAt, level: gameLevel(g) })), typed);
  }

  /** The training format for the player's level: the mix of quick tactics, plans, endgames and long calculation. */
  function format() {
    let typed = null; try { typed = approxRating(); } catch { typed = null; }
    const level = levelNow();
    return trainingFormat(level, Number.isFinite(Number(typed)) && Number(typed) > 0 ? "typed" : "games");
  }
  /** Clock of a card: the one stored with its session (so a level change mid-session moves nothing), else the default. */
  const limitFor = (session, kind) => session?.format?.limitMs?.[kind] ?? LIMIT_MS[kind] ?? LIMIT_MS["find-move"];

  /** Today's part of a complete lesson, if the coach has one (shared/lessons/plan.js). */
  function lessonPart() {
    try { return lessonToday(lessons(), lessonNeeds({ rows: patterns.decisionRows(), games: playerGames(), now: now() })); } catch { return null; }
  }
  /** The day's cards: fewer once the player has worked on a lesson today, so that the lesson does not come on top. */
  function dayShape(part, fmt = format()) {
    const worked = part?.started ? lessons().reduce((n, l) => n + l.workedToday, 0) : 0;
    return part?.started ? lighterDay(fmt.daily, Math.max(PART_MINUTES, worked)) : fmt.daily;
  }

  function playerGames() {
    return patterns.personalGames().map(g => {
      const color = g.players.playerResolution.playerColor;
      const opp = color === "white" ? "black" : "white";
      const r = g.chess.result;
      const outcome = r === "1/2-1/2" ? "draw" : (r === "1-0") === (color === "white") ? "win" : "loss";
      return { id: g.id, startedAt: g.timing.startedAt ?? g.provenance.firstImportedAt, rating: g.players[color]?.rating ?? null,
        opponent: g.players[opp]?.name ?? null, opponentRating: g.players[opp]?.rating ?? null, color, outcome,
        control: controlLabel(g.timing.timeControl), plies: g.chess.movesUci.length };
    });
  }

  /** Adds cards for new analysed mistakes. Own cards whose source decision disappeared are skipped at session time. */
  function syncOwnCards(rows) {
    const fromPatterns = rows.filter(r => r.patternId).flatMap(cardsFromRow);
    // Opening mistakes from the player's opening gaps (see server/openings). A position already drilled as a
    // pattern card keeps that card: both use the same id, and the pattern card comes first.
    const seen = new Set(fromPatterns.map(c => c.id));
    const fromOpenings = (() => { try { return openingRows ? openingRows() : []; } catch { return []; } })()
      .map(cardFromOpeningRow).filter(c => c && !seen.has(c.id));
    for (const c of fromOpenings) seen.add(c.id);
    // Costly decisions from the player's weak contexts (see server/contexts), after pattern and opening cards.
    const fromContexts = (() => { try { return contextRows ? contextRows() : []; } catch { return []; } })()
      .map(cardFromContextRow).filter(c => c && !seen.has(c.id));
    for (const c of fromContexts) seen.add(c.id);
    // Quiet strategic positions from the player's strategic themes (see server/strategy), last.
    const fromStrategy = (() => { try { return strategyRows ? strategyRows() : []; } catch { return []; } })()
      .map(cardFromStrategyRow).filter(c => c && !seen.has(c.id));
    const fresh = [...fromPatterns, ...fromOpenings, ...fromContexts, ...fromStrategy];
    const known = store.read().cards;
    const missing = fresh.filter(c => !known[c.id]);
    // Strategic cards stored before "find-plan" existed were plain "find-move" cards: they become plan cards.
    const upgrade = Object.values(known).filter(c => c.strategyTheme && c.kind === "find-move").map(c => c.id);
    if (missing.length || upgrade.length) store.mutate(s => {
      for (const c of missing) s.cards[c.id] = c;
      for (const id of upgrade) s.cards[id] = { ...s.cards[id], kind: "find-plan" };
    });
    return new Set(fresh.map(c => c.id));
  }

  /** One brain for every surface: curriculum slots for patterns, strategic themes as hypotheses (shared/coach/brain.js). */
  function brain() {
    const strategy = (() => { try { return strategySummary ? strategySummary() : null; } catch { return null; } })();
    return { value: buildCoachBrain({ patternSummary: patterns.summary(), strategySummary: strategy, log: store.read().log }), strategy };
  }

  function patternWeights() {
    const weights = { ...brain().value.weights };
    // The coach plan's focus for this week comes first: its drills lead the new own mistakes and the puzzles.
    const focus = store.read().plans?.[isoWeek(now())]?.patternId;
    if (focus) weights[focus] = ((weights[focus] ?? 0) + 1) * FOCUS_WEIGHT;
    return weights;
  }

  function today() { return localDay(now()); }

  function activeSession() {
    const s = store.read().sessions.at(-1);
    return s && s.date === today() && !s.finishedAt ? s : null;
  }

  function startSession(options = {}) {
    const existing = activeSession();
    if (existing) return sessionView(existing.id);
    const rows = patterns.decisionRows();
    const validOwn = syncOwnCards(rows);
    const state = store.read();
    const cards = Object.values(state.cards).filter(c => c.source !== "own" || validOwn.has(c.id));
    // Seen lately in another mode: a new card for that position waits. Reviews already scheduled do not.
    const recent = recentPositions();
    const introduced = new Set(cards.filter(c => c.source === "puzzle").map(c => c.puzzleId));
    const rating = latestRating(playerGames());
    // Puzzle ratings are on the Lichess scale: aim at the player's level converted to it (shared/coach/level.js).
    const target = puzzleTarget(levelNow()) ?? 1300;
    const pool = loadBank().rows.filter(p => !introduced.has(p.id) && !recent.has(puzzleKey(p.id)) && Math.abs(p.rating - target) <= 400).slice(0, 4000).map(cardFromPuzzle);
    const strategyFocus = store.read().plans?.[isoWeek(now())]?.strategyTheme ?? null;
    const fmt = format(); const lesson = lessonPart(); const shape = dayShape(lesson, fmt);
    const input = { cards, puzzles: pool, patternWeights: patternWeights(), rating: target, now: now(), seed: today(), options: { ...SESSION_DEFAULTS, ...shape, strategyFocus, ...options } };
    let plan = buildDailySession({ ...input, waits: c => recent.has(positionKey(c.fen)) });
    // Nothing else to train today: a position seen elsewhere is better than an empty session.
    if (!plan.cardIds.length) plan = buildDailySession(input);
    const reviewed = new Set(cards.filter(c => c.state?.reps).map(c => c.id));
    const poolById = new Map(pool.map(c => [c.id, c]));
    const session = { id: randomUUID(), date: today(), startedAt: new Date(now()).toISOString(), finishedAt: null, minutes: plan.minutes,
      index: 0, rating, lesson: lesson?.started ? { id: lesson.id } : null, format: { version: fmt.version, band: fmt.band, level: fmt.level, limitMs: fmt.limitMs }, items: plan.cardIds.map(cardId => ({ cardId, review: reviewed.has(cardId), step: 0, servedAt: null, status: "pending", moves: [] })),
      stats: { due: plan.dueCount, newOwn: plan.newOwn, newOpening: plan.newOpening, newContext: plan.newContext, newStrategy: plan.newStrategy, newPuzzles: plan.newPuzzles, newEndgames: plan.newEndgames } };
    if (session.items[0]) Object.assign(session.items[0], { servedAt: session.startedAt, status: "active" });
    store.mutate(s => { for (const id of plan.cardIds) if (poolById.has(id) && !s.cards[id]) s.cards[id] = poolById.get(id); s.sessions.push(session); s.sessions = s.sessions.slice(-120); });
    return sessionView(session.id);
  }

  // ---------- first session after onboarding ----------
  function firstFinding() {
    const finding = buildFirstFinding({ summary: patterns.summary(), rows: patterns.decisionRows(), preferred: brain().value.preferredFocus });
    const { positionRows, ...value } = finding;
    return { ...value, job: patterns.summary().job, first: store.read().first ?? null };
  }

  /** Three of the player's own positions for the finding, as a short session of its own. */
  function startFirstSession() {
    const finding = buildFirstFinding({ summary: patterns.summary(), rows: patterns.decisionRows(), preferred: brain().value.preferredFocus });
    if (finding.status !== "ok" || !finding.positionRows.length) throw new Error("first_not_ready");
    const prefer = finding.hypothesis.category === "reply_search" ? "refutation" : "find-move";
    const cards = finding.positionRows.map(r => { const all = cardsFromRow(r); return all.find(c => c.kind === prefer) ?? all[0]; }).filter(Boolean);
    if (!cards.length) throw new Error("first_not_ready");
    const at = new Date(now()).toISOString();
    const session = { id: randomUUID(), kind: "first", date: today(), startedAt: at, finishedAt: null, minutes: 10, index: 0, rating: latestRating(playerGames()),
      items: cards.map(c => ({ cardId: c.id, step: 0, servedAt: null, status: "pending", moves: [] })), stats: { due: 0, newOwn: cards.length, newPuzzles: 0 } };
    Object.assign(session.items[0], { servedAt: at, status: "active" });
    store.mutate(s => {
      for (const c of cards) if (!s.cards[c.id]) s.cards[c.id] = c;
      s.sessions.push(session); s.sessions = s.sessions.slice(-120);
      s.first = { sessionId: session.id, patternId: finding.pattern.id, hypothesis: finding.hypothesis.category, startedAt: at, version: finding.version };
    });
    return sessionView(session.id);
  }

  function findSession(id) {
    const session = store.read().sessions.find(s => s.id === id);
    if (!session) throw new Error("session_not_found");
    return session;
  }

  function currentFen(card, step) {
    const view = presentCard(card); const chess = new Chess(view.fen);
    for (const uci of card.solution.slice(0, step * 2)) applyUci(chess, uci);
    return chess.fen();
  }

  function itemDto(session, index) {
    const item = session.items[index]; if (!item) return null;
    const card = store.read().cards[item.cardId]; if (!card) return null;
    const view = presentCard(card);
    return { index, cardId: card.id, kind: card.kind, source: card.source, patternId: card.patternId, openingId: card.openingId ?? null, contextId: card.contextId ?? null, strategyTheme: card.strategyTheme ?? null, themes: card.themes ?? [], rating: card.rating ?? null,
      gameId: card.gameId ?? null, moveNumber: card.moveNumber ?? null, puzzleId: card.puzzleId ?? null,
      fen: currentFen(card, item.step), orientation: view.orientation, solverColor: view.solverColor, candidateSan: view.candidateSan,
      lastMove: item.step === 0 ? view.lastMove : item.lastReply ?? null, step: item.step, steps: view.steps, limitMs: limitFor(session, card.kind),
      servedAt: item.servedAt, status: item.status, feedback: item.feedback ?? null, review: Boolean(item.review), reviews: card.state?.reps ?? 0,
      plan: isPlanCard(card) ? planDto(card, item) : null };
  }

  /** Questions for a plan card. Accepted answers stay hidden until the move is made. */
  function planDto(card, item) {
    const questions = planQuestions({ fen: card.fen, theme: card.strategyTheme });
    const done = ["correct", "failed"].includes(item.status);
    return { questions: questions.map(q => ({ id: q.id, kind: q.kind, options: q.options ?? null, ...(done && q.accepted ? { accepted: q.accepted } : {}) })),
      answered: Boolean(item.plan), answers: item.plan ?? null };
  }

  /** Stores the player's answers about the position before they move. */
  function submitPlan(id, input) {
    return store.mutate(s => {
      const live = s.sessions.find(x => x.id === id); if (!live) throw new Error("session_not_found");
      const it = live.items[live.index]; if (!it || it.status !== "active") throw new Error("item_not_active");
      const card = s.cards[it.cardId]; if (!isPlanCard(card)) throw new Error("invalid_request");
      const questions = planQuestions({ fen: card.fen, theme: card.strategyTheme });
      const raw = input?.answers && typeof input.answers === "object" ? input.answers : {};
      const answers = {};
      for (const q of questions) {
        const v = raw[q.id]; if (v === undefined || v === null || v === "") continue;
        if (q.kind === "square" && /^[a-h][1-8]$/.test(String(v))) answers[q.id] = String(v);
        if (q.kind === "choice" && q.options.includes(String(v))) answers[q.id] = String(v);
        if (q.kind === "text") answers[q.id] = clip(String(v), 600);
      }
      const confidence = CONFIDENCE.includes(Number(answers.confidence)) ? Number(answers.confidence) : null;
      it.plan = { answers, confidence, at: new Date(now()).toISOString() };
      return { status: "planned", item: itemDto(live, live.index) };
    });
  }

  function sessionView(id) {
    const session = findSession(id);
    // A move the engine could not check is neither right nor wrong: it stays out of the score.
    const isUnverified = i => Boolean(i.feedback?.unverified);
    const done = session.items.filter(i => ["correct", "failed"].includes(i.status) && !isUnverified(i));
    const elapsedMs = now() - Date.parse(session.startedAt);
    return { id: session.id, kind: session.kind ?? "daily", date: session.date, startedAt: session.startedAt, finishedAt: session.finishedAt, minutes: session.minutes, lesson: session.lesson ?? null,
      total: session.items.length, index: session.index, answered: done.length, correct: done.filter(i => i.status === "correct").length, unverified: session.items.filter(isUnverified).length,
      elapsedMs, overTime: elapsedMs > session.minutes * 60_000, stats: session.stats,
      current: session.finishedAt ? null : itemDto(session, session.index) };
  }

  function finishItem(s, session, item, card, { correct, revealed = false, alternative = false, answeredAt = now() }) {
    const elapsedMs = answeredAt - Date.parse(item.servedAt);
    // Plan cards: the move is the decision; the answers about the position are the reasoning. Both are kept.
    const planCheck = isPlanCard(card) ? checkPlanAnswers(planQuestions({ fen: card.fen, theme: card.strategyTheme }), item.plan?.answers ?? {}) : null;
    const baseGrade = gradeAnswer({ correct, revealed, elapsedMs, limitMs: limitFor(session, card.kind) });
    const grade = planCheck ? planGrade(baseGrade, { correct, reasoningCorrect: planCheck.reasoningCorrect }) : baseGrade;
    const nextState = scheduleCard(card.state ?? newCardState(now()), grade, now());
    s.cards[card.id] = { ...card, state: nextState };
    const view = presentCard(card);
    const line = describeLine(view.fen, card.solution);
    item.status = correct ? "correct" : "failed";
    item.feedback = { correct, revealed, alternative, grade, elapsedMs, limitMs: limitFor(session, card.kind), nextDue: nextState.due,
      intervalDays: nextState.intervalDays, solutionSan: line.san, startFen: view.fen, playedSan: item.playedSan ?? null,
      ...(planCheck ? { plan: { decisionCorrect: correct, reasoningCorrect: planCheck.reasoningCorrect, results: planCheck.results, confidence: item.plan?.confidence ?? null } } : {}) };
    s.log.push({ kind: "answer", at: new Date(now()).toISOString(), sessionId: session.id, cardId: card.id, source: card.source,
      cardKind: card.kind, patternId: card.patternId, strategyTheme: card.strategyTheme ?? null, correct, revealed, grade, elapsedMs,
      // Provenance for the coach brain: how often this position was seen before, and whether the board questions were answered.
      priorReps: card.state?.reps ?? 0,
      ...(planCheck ? { reasoningCorrect: planCheck.reasoningCorrect, planAnswered: planCheck.unanswered === 0, confidence: item.plan?.confidence ?? null } : {}) });
    if (s.log.length > MAX_LOG) s.log = s.log.slice(-MAX_LOG);
  }

  async function move(id, moveUci) {
    const session = findSession(id);
    const item = session.items[session.index];
    if (!item || item.status !== "active") throw new Error("item_not_active");
    const card = store.read().cards[item.cardId];
    if (isPlanCard(card) && !item.plan) throw new Error("plan_first");
    const fen = currentFen(card, item.step);
    const probe = new Chess(fen); const played = applyUci(probe, String(moveUci ?? ""));
    if (!played) throw new Error("illegal_move");
    // The engine's checking time is not the player's thinking time.
    const answeredAt = now();
    let result = checkStep(fen, card.solution, item.step, moveUci);
    let alternative = false; let engineUnavailable = false; let engineLines = null;
    if (!result.ok && card.allowEngineAlternatives && card.solution.length === 1) {
      const evaluation = await evaluate({ fen, moveUci });
      if (ACCEPTED.has(evaluation?.status)) { result = { ok: true }; alternative = true; }
      else if (!evaluation?.verified) engineUnavailable = true;
      // The engine's lines for the move made in the drill, so the explanation can say what that move does and allows.
      else if (isPlanCard(card)) engineLines = { bestPv: (evaluation.best?.pvUci ?? []).slice(0, 8), playedPv: (evaluation.played?.pvUci ?? []).slice(0, 8) };
    } else if (!result.ok && card.source === "puzzle") {
      const check = await checkAlternative({ fen, playedUci: moveUci, line: card.solution.slice(item.step * 2), analyse });
      if (check.accepted) { result = { ok: true }; alternative = true; }
      else if (!check.verified) engineUnavailable = true;
    }
    return store.mutate(s => {
      const live = s.sessions.find(x => x.id === id); const it = live.items[live.index];
      if (live.index !== session.index || it?.status !== "active") throw new Error("item_not_active");
      it.moves.push(moveUci); it.playedSan = played.san;
      if (engineLines) it.engineLines = engineLines;
      const liveCard = s.cards[it.cardId];
      if (result.ok && !alternative && !result.mate && liveCard.solution[it.step * 2 + 1]) {
        const reply = liveCard.solution[it.step * 2 + 1];
        const after = new Chess(fen); applyUci(after, moveUci); const r = applyUci(after, reply);
        // Some lines end on the opponent's forced reply; the solver has nothing left to find.
        if (!liveCard.solution[it.step * 2 + 2]) { finishItem(s, live, it, liveCard, { correct: true, answeredAt }); return { status: it.status, item: itemDto(live, live.index) }; }
        it.step += 1; it.lastReply = { from: reply.slice(0, 2), to: reply.slice(2, 4) };
        return { status: "continue", replySan: r?.san ?? null, item: itemDto(live, live.index) };
      }
      if (engineUnavailable && !result.ok) {
        it.status = "failed";
        it.feedback = { correct: false, revealed: false, unverified: true, grade: null, solutionSan: describeLine(presentCard(liveCard).fen, liveCard.solution).san, startFen: presentCard(liveCard).fen, playedSan: played.san };
        return { status: "unverified", item: itemDto(live, live.index) };
      }
      finishItem(s, live, it, liveCard, { correct: result.ok, alternative, answeredAt });
      return { status: it.status, item: itemDto(live, live.index) };
    });
  }

  function reveal(id) {
    return store.mutate(s => {
      const live = s.sessions.find(x => x.id === id); if (!live) throw new Error("session_not_found");
      const it = live.items[live.index]; if (!it || it.status !== "active") throw new Error("item_not_active");
      finishItem(s, live, it, s.cards[it.cardId], { correct: false, revealed: true });
      return { status: "failed", item: itemDto(live, live.index) };
    });
  }

  function next(id) {
    store.mutate(s => {
      const live = s.sessions.find(x => x.id === id); if (!live) throw new Error("session_not_found");
      const it = live.items[live.index];
      if (it && it.status === "active") throw new Error("item_not_answered");
      live.index += 1;
      const overTime = now() - Date.parse(live.startedAt) > live.minutes * 60_000;
      if (live.index >= live.items.length || overTime) { live.finishedAt = new Date(now()).toISOString(); return; }
      Object.assign(live.items[live.index], { status: "active", servedAt: new Date(now()).toISOString() });
    });
    return sessionView(id);
  }

  function finish(id) {
    store.mutate(s => { const live = s.sessions.find(x => x.id === id); if (live && !live.finishedAt) live.finishedAt = new Date(now()).toISOString(); });
    return sessionView(id);
  }

  /** The engine's refutation line after the played move: the whole line when the analysis kept it. */
  const replyLine = (row) => (row?.replyPv?.length ? row.replyPv : row?.replyUci ? [row.replyUci] : []);

  async function explainItem(id, index, locale) {
    const session = findSession(id); const item = session.items[index];
    if (!item || !["correct", "failed"].includes(item.status)) throw new Error("item_not_answered");
    const card = store.read().cards[item.cardId];
    if (isPlanCard(card)) {
      const questions = planQuestions({ fen: card.fen, theme: card.strategyTheme });
      const check = checkPlanAnswers(questions, item.plan?.answers ?? {});
      // The move judged is the one made in this drill; the game move is used only when they are the same or the drill
      // move has no engine line. The longer best line wins, so the facts can show what the solution actually does.
      const drillUci = item.moves?.[0] ?? null; const gameUci = card.context?.playedUci ?? null;
      const contextBest = card.context?.bestPv?.length ? card.context.bestPv : card.solution;
      const bestUci = (item.engineLines?.bestPv?.length ?? 0) > contextBest.length && item.engineLines.bestPv[0] === contextBest[0] ? item.engineLines.bestPv : contextBest;
      const [playedUci, replyUci] = drillUci && drillUci !== gameUci && item.engineLines?.playedPv?.[0] === drillUci
        ? [drillUci, item.engineLines.playedPv.slice(1)]
        : drillUci && drillUci !== gameUci ? [drillUci, []] : [gameUci, replyLine(card.context)];
      const claims = buildClaimFacts({ fen: card.fen, playedUci, replyUci, bestUci, attacks: true });
      const facts = { theme: card.strategyTheme, side: new Chess(card.fen).turn() === "w" ? "white" : "black",
        bestLine: lineSan(card.fen, bestUci),
        playedSan: item.playedSan ?? null, gameSan: lineSan(card.fen, gameUci ? [gameUci] : [])[0] ?? null,
        playedLine: lineSan(card.fen, playedUci ? [playedUci, ...replyUci] : []),
        position: positionFacts(card.fen), checks: check.results.map(r => ({ id: r.id, correct: r.correct, given: r.given, accepted: r.accepted })),
        decisionCorrect: item.status === "correct",
        claims };
      const plan = { opponentIdea: item.plan?.answers?.["opponent-idea"] ?? null, plan: item.plan?.answers?.plan ?? null, confidence: item.plan?.confidence ?? null };
      const candidates = namedCandidates(plan.plan ?? "", card.fen);
      const llm = explain.coachPlan ? await explain.coachPlan({ facts, plan, candidates, locale }) : { status: "unavailable", text: null };
      return { facts: null, planFacts: facts, lesson: planLesson({ claims, decisionCorrect: facts.decisionCorrect, playedSan: item.playedSan ?? null }), llm: llm.status === "ok" ? llm : { ...llm, assessment: null } };
    }
    let facts;
    if (card.kind === "refutation") facts = buildFacts({ fen: card.fen, candidateUci: card.candidateUci, punishUci: card.solution, bestUci: card.context?.bestPv ?? [] });
    else if (card.source === "own") facts = buildFacts({ fen: card.fen, candidateUci: card.context?.playedUci, punishUci: replyLine(card.context), bestUci: card.context?.bestPv?.length ? card.context.bestPv : card.solution });
    else facts = buildFacts({ fen: card.fen, bestUci: card.solution });
    const llm = await explain.explain({ facts, locale, kind: card.kind });
    return { facts, llm };
  }

  // ---------- post-game review ----------
  function moments(rows, gameId) {
    return rows.filter(r => r.gameId === gameId && r.patternId).sort((a, b) => (b.loss ?? 0) - (a.loss ?? 0)).slice(0, 3).sort((a, b) => a.ply - b.ply);
  }

  function reviewList() {
    const rows = patterns.decisionRows(); const reviews = store.read().reviews;
    const analysed = new Set(rows.map(r => r.gameId));
    const annotated = new Set((() => { try { return annotations() ?? []; } catch { return []; } })().map(a => a.gameId));
    const drafts = store.read().annotations ?? {};
    return playerGames().slice(0, 20).map(g => ({ ...g, analysed: analysed.has(g.id), moments: moments(rows, g.id).length,
      reviewed: Boolean(reviews[g.id]?.completedAt) || annotated.has(g.id), started: Boolean(reviews[g.id]),
      annotation: annotated.has(g.id) ? "submitted" : drafts[g.id]?.marks?.length ? "draft" : null }));
  }

  function reviewGame(gameId) {
    const rows = patterns.decisionRows();
    const game = playerGames().find(g => g.id === gameId);
    if (!game) throw new Error("game_not_found");
    const list = moments(rows, gameId);
    const review = store.read().reviews[gameId] ?? { answers: {} };
    return { game, analysed: rows.some(r => r.gameId === gameId), completedAt: review.completedAt ?? null,
      moments: list.map((r, index) => {
        const answer = review.answers[index];
        return { index, fen: r.fen, moveNumber: r.moveNumber, color: r.fen.split(" ")[1] === "w" ? "white" : "black", patternId: r.patternId,
          answered: Boolean(answer), answer: answer ? revealMoment(r, answer) : null };
      }) };
  }

  function momentFacts(r) {
    return buildFacts({ fen: r.fen, candidateUci: r.moveUci, punishUci: replyLine(r), bestUci: r.referencePv ?? [r.referenceUci] });
  }

  function revealMoment(r, answer) {
    const facts = momentFacts(r);
    return { cause: answer.cause, trySan: answer.trySan ?? null, tryStatus: answer.tryStatus ?? null, facts,
      thought: answer.thought ?? null, thoughtSource: answer.thoughtSource ?? null, thoughtRead: answer.thoughtRead ?? null, coach: answer.coach ?? null };
  }

  async function answerMoment(gameId, index, { tryUci, cause, thought: rawThought = null, thoughtSource = "text" }) {
    if (!REVIEW_CAUSES.includes(cause)) throw new Error("invalid_request");
    const list = moments(patterns.decisionRows(), gameId); const r = list[index];
    if (!r) throw new Error("moment_not_found");
    // The player's own analysis, typed or dictated, read against the engine facts before any engine line is shown.
    const thought = normalizeThought(typeof rawThought === "string" ? rawThought.replace(/<\/?player_analysis>/gi, " ") : null);
    const source = THOUGHT_SOURCES.includes(thoughtSource) ? thoughtSource : "text";
    const thoughtRead = thought ? readThought(thought, momentFacts(r), r.fen) : null;
    let trySan = null; let tryStatus = null;
    if (tryUci) {
      const move = applyUci(new Chess(r.fen), tryUci);
      if (!move) throw new Error("illegal_move");
      trySan = move.san;
      if (tryUci === r.referenceUci) tryStatus = "verified_best";
      else if (tryUci === r.moveUci) tryStatus = "same_as_game";
      else { const ev = await evaluate({ fen: r.fen, moveUci: tryUci }); tryStatus = ev?.verified ? ev.status : "unverified"; }
    }
    store.mutate(s => {
      const review = (s.reviews[gameId] ??= { startedAt: new Date(now()).toISOString(), answers: {} });
      review.answers[index] = { cause, tryUci: tryUci ?? null, trySan, tryStatus, at: new Date(now()).toISOString(),
        ...(thought ? { thought, thoughtSource: source, thoughtRead } : {}) };
      if (Object.keys(review.answers).length >= list.length) review.completedAt ??= new Date(now()).toISOString();
    });
    // The moment is already a spaced-repetition card (both framings); make sure it exists now.
    syncOwnCards([r]);
    return reviewGame(gameId);
  }

  async function explainMoment(gameId, index, locale) {
    const r = moments(patterns.decisionRows(), gameId)[index];
    if (!r) throw new Error("moment_not_found");
    if (!store.read().reviews[gameId]?.answers?.[index]) throw new Error("moment_not_answered");
    const facts = momentFacts(r);
    return { facts, llm: await explain.explain({ facts, locale, kind: "game-review" }) };
  }

  /** Coach feedback on the player's own analysis of a moment. Stored with the answer, so it is asked for once. */
  async function coachMoment(gameId, index, locale) {
    const r = moments(patterns.decisionRows(), gameId)[index];
    if (!r) throw new Error("moment_not_found");
    const answer = store.read().reviews[gameId]?.answers?.[index];
    if (!answer) throw new Error("moment_not_answered");
    if (!answer.thought) throw new Error("no_thought");
    if (answer.coach?.status === "ok" && answer.coach.locale === locale) return { read: answer.thoughtRead, coach: answer.coach };
    const facts = momentFacts(r);
    const read = answer.thoughtRead ?? readThought(answer.thought, facts, r.fen);
    const result = explain.coachThinking
      ? await explain.coachThinking({ facts, thought: answer.thought, candidates: read.candidates, locale })
      : { status: "unavailable", text: null, assessment: null };
    const coach = { status: result.status, text: result.text ?? null, assessment: result.assessment ?? null, locale, explanationId: result.explanationId ?? null };
    if (coach.status === "ok") store.mutate(s => { const a = s.reviews[gameId]?.answers?.[index]; if (a) a.coach = coach; });
    return { read, coach };
  }

  // ---------- weekly coach plan ----------
  function plan() {
    const rows = patterns.decisionRows(); const state = store.read(); const week = isoWeek(now());
    const games = playerGames();
    const { value: coach, strategy } = brain();
    // A study cycle in force sets the focus, the theme and the training days for its four-week block (shared/coach/cycle.js).
    const cycle = cycleNowSafe();
    const rules = cycle ? { ...PLAN_RULES, targetTrainingDays: cycle.trainingDays } : PLAN_RULES;
    // A game annotated in full ("Comenta tu partida") counts as reviewed.
    const reviews = { ...state.reviews };
    for (const a of (() => { try { return annotations() ?? []; } catch { return []; } })()) {
      reviews[a.gameId] = { answers: {}, ...reviews[a.gameId], completedAt: reviews[a.gameId]?.completedAt ?? a.at };
    }
    const value = buildWeeklyPlan({ rows, games, log: state.log, reviews, patternIds, locked: state.plans?.[week] ?? null, preferred: cycle?.patternId ?? coach.preferredFocus, now: now(), rules });
    // The strategic theme of the week comes from the cycle's block, else the brain (supported hypotheses first), also locked for the week.
    const lockedTheme = state.plans?.[week]?.strategyTheme ?? null;
    const themeId = lockedTheme ?? cycle?.themeId ?? coach.strategy.themeId ?? null;
    const themeRow = strategy?.themes?.find(t => t.id === themeId) ?? null;
    value.strategy = themeId ? { themeId, errors: themeRow?.errors ?? 0, per100: themeRow?.per100 ?? null, practicePositions: themeRow?.practicePositions ?? 0 } : null;
    const strategyAnswers = state.log.filter(e => e.kind === "answer" && isoWeek(e.at) === week && e.strategyTheme && e.strategyTheme === themeId);
    value.commitments.strategyDrills = { done: strategyAnswers.length, correct: strategyAnswers.filter(e => e.correct).length,
      // Plan cards also record whether the board reading was right, apart from the move.
      readings: strategyAnswers.filter(e => typeof e.reasoningCorrect === "boolean").length, readingsCorrect: strategyAnswers.filter(e => e.reasoningCorrect === true).length };
    // Lock the focus for the whole week so the drills and the check do not move under the player's feet.
    if ((value.focus && state.plans?.[week]?.patternId !== value.focus.patternId) || (themeId && lockedTheme !== themeId)) {
      store.mutate(s => {
        s.plans ??= {};
        s.plans[week] = { ...(s.plans[week] ?? {}), ...(value.focus ? { patternId: value.focus.patternId, setAt: value.focus.setAt } : {}), ...(themeId ? { strategyTheme: themeId } : {}) };
        const keep = Object.keys(s.plans).sort().slice(-12); s.plans = Object.fromEntries(keep.map(k => [k, s.plans[k]]));
      });
    }
    const cards = Object.values(store.read().cards).filter(c => c.source === "own" && value.focus && c.patternId === value.focus.patternId);
    const recentGame = games.find(g => rows.some(r => r.gameId === g.id && r.patternId === value.focus?.patternId));
    const tactic = value.focus && coach.tactical.primary?.patternId === value.focus.patternId ? coach.tactical.primary : null;
    value.brain = { version: coach.version, focusSource: tactic ? "curriculum" : value.focus ? "recent_errors" : null,
      tactical: tactic ? { action: tactic.action, reasonKey: tactic.reasonKey, hypothesis: tactic.hypothesis } : null,
      strategy: coach.strategy.hypotheses.find(h => h.themeId === themeId) ?? null,
      support: coach.tactical.support?.patternId ?? null, maintenance: coach.tactical.maintenance?.patternId ?? null };
    // "Cálculo serio": two sessions a week of long calculation with a written tree (server/calculation).
    const calc = (() => { try { return calcWeek ? calcWeek() : null; } catch { return null; } })();
    if (calc) value.commitments.calculation = { done: calc.done, target: calc.target };
    // The mix of the week for the player's level (shared/coach/format.js).
    value.format = format();
    value.cycle = cycle;
    // What the lessons' own tests show. It is kept apart from the rates above, which come from real games.
    value.lessons = (() => { try { return { today: lessonPart(), all: lessons() }; } catch { return { today: null, all: [] }; } })();
    return { ...value, drills: { total: cards.length, due: dueCards(cards, now()).length, fresh: cards.filter(c => !c.state).length },
      exampleGameId: recentGame?.id ?? null };
  }

  // ---------- overview & weekly progress ----------
  function overview() {
    const state = store.read(); const b = loadBank();
    const due = dueCards(Object.values(state.cards), now()).length;
    const todays = state.sessions.filter(s => s.date === today());
    const last = todays.at(-1) ?? null;
    // One invitation at a time: the first finding goes before a new lesson.
    const firstPending = !state.first && (patterns.summary().analyzedGames ?? 0) >= FIRST_RULES.minGames;
    const today_ = lessonPart(); const part = today_?.kind === "new" && firstPending ? null : today_; const fmt = format();
    const pendingReviews = reviewList().filter(g => g.analysed && g.moments > 0 && !g.reviewed && now() - Date.parse(g.startedAt) < 7 * 86_400_000).length;
    return { date: today(), streak: streakDays(state.log, now()), dueCards: due, totalCards: Object.keys(state.cards).length,
      bank: { available: b.available, count: b.rows.length, source: b.source }, explain: explain.status(),
      session: last ? sessionView(last.id) : null, finishedToday: todays.some(s => s.finishedAt && s.kind !== "first"), pendingReviews, first: state.first ?? null,
      analysis: patterns.summary().job, lastSyncAt: lastSyncAt(), autoSync,
      calc: (() => { try { return calcWeek ? calcWeek() : null; } catch { return null; } })(),
      format: { band: fmt.band, level: fmt.level, calcFirst: fmt.calcFirst, minutes: dayShape(part, fmt).minutes },
      cycle: cycleNowSafe(),
      lessons: (() => { try { return lessons(); } catch { return []; } })(),
      lessonToday: part && { ...part, cardMinutes: lighterDay(fmt.daily, Math.max(PART_MINUTES, part.minutes)).minutes },
      // Until this many games are analysed the plan is general: puzzles and foundations, never an invented weakness.
      games: { analyzed: patterns.summary().analyzedGames ?? 0, needed: FIRST_RULES.minGames, online: hasOnlineAccount() } };
  }

  function weekly() {
    const rows = patterns.decisionRows(); const state = store.read();
    const reports = Object.values(state.reviews).flatMap(r => Object.values(r.answers ?? {}).map(a => ({ at: a.at, cause: a.cause })));
    return { weeks: weeklyMetrics({ rows, games: playerGames(), log: state.log, reports }), streak: streakDays(state.log, now()), goalPieceLossPer100: 1.5 };
  }

  async function sync({ trigger = "manual" } = {}) {
    if (!syncRecent) throw new Error("sync_unavailable");
    const jobs = await syncRecent({ trigger });
    patterns.schedule();
    return { jobs };
  }

  /** Shared with "Cálculo serio": the puzzle bank, the puzzle level and this week's focus pattern. */
  const bankRows = () => loadBank().rows;
  const puzzleTargetNow = () => puzzleTarget(levelNow());
  const focusPattern = () => store.read().plans?.[isoWeek(now())]?.patternId ?? null;
  /** The block of the study cycle in force, or null. */
  function cycleNowSafe() { try { return cycleNow(store.read().cycles?.current ?? null, now()); } catch { return null; } }
  /** "Cálculo serio" sessions a week: the level's format plus the cycle block's extra session, if a review added one. */
  const calcTargetNow = () => Math.min(CYCLE_RULES.maxCalcPerWeek, format().calcPerWeek + (cycleNowSafe()?.calcBonus ?? 0));

  return { formatNow: format, calcTargetNow, cycleNow: cycleNowSafe, coachBrain: brain, playerGames, bankRows, puzzleTargetNow, focusPattern, overview, firstFinding, startFirstSession, startSession, sessionView, submitPlan, move, reveal, next, finish, explainItem, reviewList, reviewGame, answerMoment, explainMoment, coachMoment, plan, weekly, sync };
}
