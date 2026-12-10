/**
 * Study cycle: a plan with a horizon, the way a coach sets one. Eight or twelve weeks, split into four-week blocks
 * ("months"). The cycle starts with a few objectives measured from the player's own data, each with its starting
 * point and a target. Every block keeps one tactical focus and one strategic theme for four weeks, so the weekly
 * plan (shared/daily/plan.js) stops starting over each Monday. At the end of each block a monthly review compares the
 * block with the starting point, says what improved and what did not, and proposes what changes in the plan for the
 * next block. The player accepts the changes or keeps the plan as it is.
 *
 * Everything here is descriptive and deterministic: no model, no causal claim. "Improved" means the numbers moved
 * past a fixed threshold with enough data on both sides; otherwise the review says there is not enough data.
 */
import { CALC_RULES } from "../calculation/tree.js";
import { strategyEvidence } from "./brain.js";
import { localDay } from "../daily/metrics.js";

export const CYCLE_VERSION = "study-cycle-v1";

export const CYCLE_RULES = Object.freeze({
  lengths: Object.freeze([8, 12]),
  defaultWeeks: 12,
  blockWeeks: 4,
  // The starting point for the tactical objective: the eight weeks of games before the cycle starts.
  baselineDays: 56,
  // Decisions needed in a window (baseline or block) before the review compares rates.
  minDecisions: 80,
  // Tactical target: the focus mistake per 100 decisions down to this share of the starting point.
  tacticalTarget: 0.7,
  // Same thresholds as the weekly check: clearly better at 0.8x, clearly worse at 1.2x (and +0.5 per 100).
  betterRatio: 0.8, worseRatio: 1.2,
  // Strategic theme: board readings right on positions seen for the first time.
  minReadings: 4, readingTarget: 0.6, readingDone: 0.75,
  // "Cálculo serio": share of positions where a check passed.
  calcCheckTarget: 0.6, minCalcPositions: 3,
  // Training days a week the plan asks for, and how far a review may lower it.
  trainingDays: 5, minTrainingDays: 3,
  // Share of the planned training days done in the block: below this the plan was not really tried.
  adherenceLow: 0.6, adherenceHigh: 0.9,
  // At most this many extra "Cálculo serio" sessions a week, and never more than maxCalcPerWeek in total.
  maxCalcBonus: 1, maxCalcPerWeek: 3,
  // Rated games in a block for the review to judge real games.
  gamesPerBlock: 8,
});

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const CALC_CHECKS = ["candidates", "defence", "evaluation", "decision"];

/** Phases by cycle length: first build the habit on the focus, then deepen it, then carry it into real games. */
export function cyclePhases(weeks) {
  return weeks <= 8 ? ["foundation", "transfer"] : ["foundation", "consolidate", "transfer"];
}

const per100 = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const share = (n, d) => (d > 0 ? Math.round((n / d) * 100) / 100 : null);

/** Errors of one pattern per 100 decisions, in the games started in [from, to). */
export function patternRate({ rows, games, patternId, from, to }) {
  const ids = new Set(games.filter((g) => { const t = Date.parse(g.startedAt); return t >= from && t < to; }).map((g) => g.id));
  const window = rows.filter((r) => ids.has(r.gameId));
  const errors = window.filter((r) => r.patternId === patternId).length;
  return { games: ids.size, decisions: window.length, errors, per100: per100(errors, window.length) };
}

/** Board readings on strategic positions seen for the first time, answered in [from, to). */
export function readingRate({ log, themeId, from = -Infinity, to = Infinity }) {
  if (!themeId) return { readings: 0, correct: 0, share: null, moves: 0, movesCorrect: 0 };
  const obs = strategyEvidence(log, themeId).observations.filter((o) => { const t = Date.parse(o.at); return t >= from && t < to; });
  const readings = obs.filter((o) => o.reading !== null);
  const correct = readings.filter((o) => o.reading).length;
  return { readings: readings.length, correct, share: share(correct, readings.length), moves: obs.length, movesCorrect: obs.filter((o) => o.move).length };
}

const calcAt = (s) => s.finishedAt ?? (s.positions ?? []).map((p) => p.submittedAt).filter(Boolean).sort().at(-1) ?? s.startedAt;

/** "Cálculo serio" in [from, to): sessions that count for the week, positions corrected and each check's pass share. */
export function calcRate({ sessions = [], from = -Infinity, to = Infinity }) {
  const inWindow = sessions.filter((s) => { const t = Date.parse(calcAt(s)); return t >= from && t < to; });
  const graded = (s) => (s.positions ?? []).filter((p) => p.result).length;
  const counted = inWindow.filter((s) => graded(s) >= Math.min(CALC_RULES.minGradedForWeek, (s.positions ?? []).length));
  const results = inWindow.flatMap((s) => (s.positions ?? []).filter((p) => p.result?.grade?.checks).map((p) => p.result.grade.checks));
  const checks = {};
  for (const k of CALC_CHECKS) {
    const scored = results.filter((c) => c[k] && c[k].ok !== null && c[k].ok !== undefined);
    checks[k] = { scored: scored.length, ok: scored.filter((c) => c[k].ok === true).length, share: share(scored.filter((c) => c[k].ok === true).length, scored.length) };
  }
  return { sessions: counted.length, positions: results.length, checks };
}

/** The check with the lowest pass share (enough positions only), the habit to work on next. */
export function weakestCheck(calc, rules = CYCLE_RULES) {
  const rows = CALC_CHECKS.map((k) => ({ id: k, ...calc.checks[k] })).filter((c) => c.scored >= rules.minCalcPositions);
  if (!rows.length) return null;
  const worst = rows.reduce((a, b) => (b.share < a.share ? b : a));
  return worst.share < rules.calcCheckTarget ? worst.id : null;
}

/** Training days (days with at least one answer) in [from, to). */
export function trainingDaysIn(log, from, to) {
  return new Set(log.filter((e) => e.kind === "answer" && Date.parse(e.at) >= from && Date.parse(e.at) < to).map((e) => localDay(e.at))).size;
}

/**
 * Starts a cycle. Objectives get their starting point from the data before `now`.
 * @param {object} input
 * @param {number} input.weeks 8 or 12
 * @param {string|null} input.patternId tactical focus (the week's locked focus, else the coach brain's primary)
 * @param {string|null} input.themeId strategic theme (the week's, else the brain's)
 * @param {object} input.format training format (shared/coach/format.js)
 * @param {string|null} input.goal the player's own goal for the cycle, in their words
 */
export function createCycle({ id, weeks = CYCLE_RULES.defaultWeeks, patternId = null, themeId = null, format, goal = null,
  rows = [], games = [], log = [], calcSessions = [], now = Date.now(), rules = CYCLE_RULES }) {
  const length = rules.lengths.includes(weeks) ? weeks : rules.defaultWeeks;
  const start = new Date(localDay(now) + "T00:00:00").getTime();
  const from = start - rules.baselineDays * DAY;
  const tactical = patternId ? patternRate({ rows, games, patternId, from, to: start }) : null;
  const reading = readingRate({ log, themeId, to: start });
  const calc = calcRate({ sessions: calcSessions, to: start });
  const calcPerWeek = format?.calcPerWeek ?? CALC_RULES.weeklyTarget;
  const ratings = games.filter((g) => g.rating && Date.parse(g.startedAt) < start).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const phases = cyclePhases(length);
  return {
    version: CYCLE_VERSION, id, weeks: length, startedAt: new Date(start).toISOString(),
    endsAt: new Date(start + length * WEEK).toISOString(),
    goal: goal ? String(goal).slice(0, 280) : null,
    level: { band: format?.band ?? null, level: format?.level ?? null },
    baseline: {
      from: new Date(from).toISOString(),
      tactical: tactical && patternId ? { patternId, ...tactical } : null,
      strategy: themeId ? { themeId, ...reading } : null,
      calc,
      rating: ratings.at(-1)?.rating ?? null,
    },
    objectives: {
      tactical: patternId ? { patternId, target: tactical?.per100 != null && tactical.decisions >= rules.minDecisions ? Math.round(tactical.per100 * rules.tacticalTarget * 10) / 10 : null } : null,
      strategy: themeId ? { themeId, target: rules.readingTarget } : null,
      calc: { sessions: calcPerWeek * length, checkTarget: rules.calcCheckTarget },
      habit: { daysPerWeek: rules.trainingDays },
    },
    blocks: phases.map((phase, index) => ({ index, phase,
      startsAt: new Date(start + index * rules.blockWeeks * WEEK).toISOString(),
      endsAt: new Date(start + (index + 1) * rules.blockWeeks * WEEK).toISOString(),
      // The first block uses the starting focus; later blocks get theirs from the review before them.
      ...(index === 0 ? { patternId, themeId, calcBonus: 0, trainingDays: rules.trainingDays } : {}),
      review: null })),
    finishedAt: null,
  };
}

/**
 * Where the cycle stands now: the block in force (the first one whose review is not done), the week of the cycle and
 * whether a monthly review is due. A block in force past its end keeps its focus until the review is done.
 */
export function cycleNow(cycle, now = Date.now()) {
  if (!cycle || cycle.finishedAt) return null;
  const index = cycle.blocks.findIndex((b) => !b.review);
  const block = cycle.blocks[index === -1 ? cycle.blocks.length - 1 : index];
  const reviewDue = index !== -1 && now >= Date.parse(block.endsAt);
  // Counted inside the block, because a late review moves the blocks after it.
  const inBlock = Math.min(CYCLE_RULES.blockWeeks, Math.max(1, Math.floor((now - Date.parse(block.startsAt)) / WEEK) + 1));
  const week = block.index * CYCLE_RULES.blockWeeks + inBlock;
  return { id: cycle.id, week, weeks: cycle.weeks, blockIndex: block.index, blocks: cycle.blocks.length, phase: block.phase,
    patternId: block.patternId ?? null, themeId: block.themeId ?? null, calcBonus: block.calcBonus ?? 0,
    trainingDays: block.trainingDays ?? CYCLE_RULES.trainingDays, reviewDue, blockEndsAt: block.endsAt };
}

function tacticalVerdict(base, cur, target, rules) {
  if (!base || !cur || base.decisions < rules.minDecisions || cur.decisions < rules.minDecisions) return "not_enough";
  const b = base.per100 ?? 0; const c = cur.per100 ?? 0;
  if (target !== null && c <= target) return "achieved";
  if (b === 0) return c >= 0.5 ? "worse" : "same";
  if (c <= b * rules.betterRatio) return "better";
  if (c >= Math.max(b * rules.worseRatio, b + 0.5)) return "worse";
  return "same";
}

/**
 * The monthly review of one block: what the block did against the starting point, and what changes next.
 * @param {object} input
 * @param {object} input.cycle the cycle
 * @param {number} input.blockIndex the block to review
 * @param {object} input.next candidates for the next block: { patternIds: [...in order], themeIds: [...in order] }
 */
export function monthlyReview({ cycle, blockIndex, rows = [], games = [], log = [], reviews = {}, calcSessions = [], calcPerWeek = CALC_RULES.weeklyTarget,
  next = { patternIds: [], themeIds: [] }, now = Date.now(), rules = CYCLE_RULES }) {
  const block = cycle.blocks[blockIndex];
  const from = Date.parse(block.startsAt);
  const to = Math.min(now, Date.parse(block.endsAt));
  const span = Math.max(1, Math.round((to - from) / WEEK));
  const patternId = block.patternId ?? null;
  const themeId = block.themeId ?? null;

  // Tactical: the block's games against the eight weeks before the cycle, for the block's focus.
  let tactical = null;
  if (patternId) {
    const baseFrom = Date.parse(cycle.baseline.from); const baseTo = Date.parse(cycle.startedAt);
    const base = cycle.baseline.tactical?.patternId === patternId ? cycle.baseline.tactical : patternRate({ rows, games, patternId, from: baseFrom, to: baseTo });
    const cur = patternRate({ rows, games, patternId, from, to: to + 1 });
    const target = cycle.objectives.tactical?.patternId === patternId ? cycle.objectives.tactical.target
      : base.decisions >= rules.minDecisions && base.per100 != null ? Math.round(base.per100 * rules.tacticalTarget * 10) / 10 : null;
    tactical = { patternId, baseline: base, block: cur, target, verdict: tacticalVerdict(base, cur, target, rules) };
  }

  // Strategy: board readings on new positions during the block.
  let strategy = null;
  if (themeId) {
    const cur = readingRate({ log, themeId, from, to: to + 1 });
    const base = readingRate({ log, themeId, to: Date.parse(cycle.startedAt) });
    const verdict = cur.readings < rules.minReadings ? "not_enough"
      : cur.share >= rules.readingDone && cur.moves > 0 && cur.movesCorrect / cur.moves >= rules.readingDone ? "achieved"
      : cur.share >= rules.readingTarget ? "better" : "not_yet";
    strategy = { themeId, baseline: base, block: cur, target: rules.readingTarget, verdict };
  }

  // Calculation: sessions against the block's target and the checks.
  const calcTarget = Math.min(rules.maxCalcPerWeek, calcPerWeek + (block.calcBonus ?? 0)) * span;
  const calcBlock = calcRate({ sessions: calcSessions, from, to: to + 1 });
  const calc = { target: calcTarget, ...calcBlock, weakest: weakestCheck(calcBlock, rules),
    baseline: cycle.baseline.calc };

  // Habit: training days, reviews of the block's games, own analyses.
  const daysTarget = (block.trainingDays ?? rules.trainingDays) * span;
  const days = trainingDaysIn(log, from, to + 1);
  const blockGames = games.filter((g) => { const t = Date.parse(g.startedAt); return t >= from && t <= to; });
  const withMoments = new Set(rows.filter((r) => r.patternId).map((r) => r.gameId));
  const reviewable = blockGames.filter((g) => withMoments.has(g.id));
  const reviewed = reviewable.filter((g) => reviews[g.id]?.completedAt);
  const adherence = Math.min(1, share(days, daysTarget) ?? 0);
  const habit = { days, target: daysTarget, adherence, games: blockGames.length, gamesTarget: rules.gamesPerBlock,
    reviews: { done: reviewed.length, total: reviewable.length } };

  // Rating over the block (descriptive, the last game's rating before and in the block).
  const rated = games.filter((g) => g.rating).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const before = rated.filter((g) => Date.parse(g.startedAt) < from).at(-1)?.rating ?? cycle.baseline.rating ?? null;
  const after = rated.filter((g) => Date.parse(g.startedAt) >= from && Date.parse(g.startedAt) <= to).at(-1)?.rating ?? null;
  const rating = { before, after };

  // What changes. Each change says what it is and why, from the numbers above.
  const changes = [];
  let nextPattern = patternId; let nextTheme = themeId;
  let calcBonus = block.calcBonus ?? 0; let trainingDays = block.trainingDays ?? rules.trainingDays;
  const done = new Set(cycle.blocks.filter((b) => b.review?.tactical?.verdict === "achieved").map((b) => b.patternId));
  if (tactical) {
    if (tactical.verdict === "achieved") {
      const candidate = next.patternIds.find((p) => p !== patternId && !done.has(p)) ?? null;
      if (candidate) { nextPattern = candidate; changes.push({ kind: "focus_next", from: patternId, to: candidate }); }
      else changes.push({ kind: "focus_keep_maintain", patternId });
    } else if (tactical.verdict === "not_enough") changes.push({ kind: "focus_keep_data", patternId, games: habit.games, gamesTarget: rules.gamesPerBlock });
    else if (tactical.verdict === "better") changes.push({ kind: "focus_keep_working", patternId });
    else if (adherence < rules.adherenceLow) changes.push({ kind: "focus_keep_volume", patternId });
    else {
      // The plan was done and the focus did not move: change the method, not the goal. More long calculation, which
      // already picks the focus pattern's own positions first.
      const bonus = Math.min(rules.maxCalcBonus, rules.maxCalcPerWeek - calcPerWeek);
      if (bonus > calcBonus) { calcBonus = bonus; changes.push({ kind: "calc_more", patternId, perWeek: calcPerWeek + bonus }); }
      else changes.push({ kind: "focus_keep_method", patternId });
    }
  }
  if (strategy) {
    if (strategy.verdict === "achieved") {
      const candidate = next.themeIds.find((t) => t !== themeId) ?? null;
      if (candidate) { nextTheme = candidate; changes.push({ kind: "theme_next", from: themeId, to: candidate }); }
    } else if (strategy.verdict === "not_enough") changes.push({ kind: "theme_keep_data", themeId, readings: strategy.block.readings, needed: rules.minReadings });
    else changes.push({ kind: "theme_keep", themeId });
  } else if (next.themeIds[0]) { nextTheme = next.themeIds[0]; changes.push({ kind: "theme_new", to: nextTheme }); }
  if (calc.weakest) changes.push({ kind: "calc_habit", check: calc.weakest });
  if (adherence < rules.adherenceLow && trainingDays > rules.minTrainingDays) {
    trainingDays -= 1; changes.push({ kind: "days_down", to: trainingDays, done: days, target: daysTarget });
  } else if (adherence >= rules.adherenceHigh && trainingDays < rules.trainingDays) {
    trainingDays += 1; changes.push({ kind: "days_up", to: trainingDays });
  }
  if (habit.reviews.total > 0 && habit.reviews.done < habit.reviews.total) changes.push({ kind: "review_games", done: habit.reviews.done, total: habit.reviews.total });

  const improved = [tactical?.verdict === "achieved" || tactical?.verdict === "better" ? "tactical" : null,
    strategy && (strategy.verdict === "achieved" || strategy.verdict === "better") ? "strategy" : null,
    calcBlock.sessions >= calcTarget && calcTarget > 0 ? "calc" : null,
    adherence >= rules.adherenceHigh ? "habit" : null].filter(Boolean);
  const notYet = [tactical && (tactical.verdict === "same" || tactical.verdict === "worse") ? "tactical" : null,
    strategy?.verdict === "not_yet" ? "strategy" : null,
    calcBlock.sessions < calcTarget ? "calc" : null,
    adherence < rules.adherenceLow ? "habit" : null].filter(Boolean);

  const last = blockIndex === cycle.blocks.length - 1;
  return { version: CYCLE_VERSION, blockIndex, phase: block.phase, from: block.startsAt, to: new Date(to).toISOString(), weeks: span,
    tactical, strategy, calc, habit, rating, improved, notYet, changes, last,
    nextBlock: last ? null : { patternId: nextPattern, themeId: nextTheme, calcBonus, trainingDays, phase: cycle.blocks[blockIndex + 1].phase } };
}

/**
 * Closes a block with its review. With `apply` the next block takes the proposed changes; without, it keeps the
 * block's plan as it was (the player's call). The last review finishes the cycle.
 */
export function applyReview(cycle, review, { apply = true, note = null, now = Date.now() } = {}) {
  const next = structuredClone(cycle);
  const block = next.blocks[review.blockIndex];
  block.review = { ...review, applied: Boolean(apply), note: note ? String(note).slice(0, 1000) : null, at: new Date(now).toISOString() };
  const following = next.blocks[review.blockIndex + 1];
  if (following) {
    const keep = { patternId: block.patternId ?? null, themeId: block.themeId ?? null, calcBonus: block.calcBonus ?? 0, trainingDays: block.trainingDays ?? CYCLE_RULES.trainingDays };
    const plan = apply && review.nextBlock ? { patternId: review.nextBlock.patternId, themeId: review.nextBlock.themeId, calcBonus: review.nextBlock.calcBonus, trainingDays: review.nextBlock.trainingDays } : keep;
    Object.assign(following, plan);
    // A late review moves the rest of the cycle: the next block starts now, not in the past.
    const shift = Math.max(0, now - Date.parse(following.startsAt));
    if (shift > DAY) {
      for (const b of next.blocks.slice(review.blockIndex + 1)) {
        b.startsAt = new Date(Date.parse(b.startsAt) + shift).toISOString();
        b.endsAt = new Date(Date.parse(b.endsAt) + shift).toISOString();
      }
      next.endsAt = next.blocks.at(-1).endsAt;
    }
  } else next.finishedAt = new Date(now).toISOString();
  return next;
}
