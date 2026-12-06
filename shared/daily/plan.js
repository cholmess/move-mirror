/**
 * Weekly coach plan: one focus pattern per week, the drills that train it, a few commitments, and a weekly check of
 * whether that pattern's error rate is going down in real games. Descriptive only: "better" means the rate in your
 * last 7 days of games is clearly below your previous 4 weeks, with enough decisions on both sides to say so.
 */
import { isoWeek, localDay } from "./metrics.js";
import { thinkingStats } from "./thinking.js";

export const PLAN_VERSION = "weekly-coach-plan-v1";
export const PLAN_RULES = {
  focusWindowDays: 28, minFocusErrors: 3,
  recentDays: 7, baselineDays: 28,
  minRecentDecisions: 40, minBaselineDecisions: 80,
  betterRatio: 0.8, worseRatio: 1.2,
  targetTrainingDays: 5, targetAnalyses: 3, historyWeeks: 6,
};
const DAY = 86_400_000;
const per100 = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

/** Pattern with the most costly errors in the last 4 weeks of games (ties keep catalog order), or null. */
export function pickFocus({ rows, games, patternIds, now, rules = PLAN_RULES }) {
  const since = now - rules.focusWindowDays * DAY;
  const recent = new Set(games.filter(g => Date.parse(g.startedAt) >= since).map(g => g.id));
  const inWindow = rows.filter(r => recent.has(r.gameId));
  const counts = new Map(patternIds.map(id => [id, 0]));
  for (const r of inWindow) if (counts.has(r.patternId)) counts.set(r.patternId, counts.get(r.patternId) + 1);
  let best = null;
  for (const [patternId, errors] of counts) if (errors >= rules.minFocusErrors && (!best || errors > best.errors)) best = { patternId, errors };
  return best ? { ...best, decisions: inWindow.length, per100: per100(best.errors, inWindow.length) } : null;
}

function rate(rows, games, patternId, from, to) {
  const ids = new Set(games.filter(g => { const t = Date.parse(g.startedAt); return t >= from && t < to; }).map(g => g.id));
  const window = rows.filter(r => ids.has(r.gameId));
  const errors = window.filter(r => r.patternId === patternId).length;
  return { games: ids.size, decisions: window.length, errors, per100: per100(errors, window.length) };
}

/** Recent 7 days against the 28 days before them, for one pattern. */
export function focusProgress({ rows, games, patternId, now, rules = PLAN_RULES }) {
  const recent = rate(rows, games, patternId, now - rules.recentDays * DAY, now + DAY);
  const baseline = rate(rows, games, patternId, now - (rules.recentDays + rules.baselineDays) * DAY, now - rules.recentDays * DAY);
  let verdict = "not_enough";
  if (recent.decisions >= rules.minRecentDecisions && baseline.decisions >= rules.minBaselineDecisions) {
    const base = baseline.per100 ?? 0; const cur = recent.per100 ?? 0;
    // With no errors before there is nothing to improve on: 0 → 0 is "same", not "better".
    if (base === 0) verdict = cur >= 0.5 ? "worse" : "same";
    else verdict = cur <= base * rules.betterRatio ? "better" : cur >= Math.max(base * rules.worseRatio, base + 0.5) ? "worse" : "same";
  }
  // Six ISO weeks of history, oldest first, so the trend is visible even when the verdict is not.
  const byWeek = new Map();
  for (let i = rules.historyWeeks - 1; i >= 0; i--) byWeek.set(isoWeek(now - i * 7 * DAY), { decisions: 0, errors: 0 });
  const gameWeek = new Map(games.map(g => [g.id, isoWeek(g.startedAt)]));
  for (const r of rows) {
    const bucket = byWeek.get(gameWeek.get(r.gameId)); if (!bucket) continue;
    bucket.decisions++; if (r.patternId === patternId) bucket.errors++;
  }
  const history = [...byWeek].map(([week, b]) => ({ week, decisions: b.decisions, errors: b.errors, per100: per100(b.errors, b.decisions) }));
  return { recent, baseline, verdict, history };
}

/**
 * @param {object} input
 * @param {Array} input.rows analysed decisions ({ gameId, patternId })
 * @param {Array} input.games { id, startedAt }
 * @param {Array} input.log daily answer log
 * @param {object} input.reviews daily review state by game id
 * @param {string[]} input.patternIds pattern catalog order
 * @param {object|null} input.locked focus already chosen for this week ({ patternId, setAt })
 */
export function buildWeeklyPlan({ rows, games, log = [], reviews = {}, patternIds, locked = null, preferred = null, now = Date.now(), rules = PLAN_RULES }) {
  const week = isoWeek(now);
  const fresh = pickFocus({ rows, games, patternIds, now, rules });
  // The coach brain's primary pattern (adaptive curriculum) wins over the plain "most repeated" count when it exists.
  const brainPick = preferred && patternIds.includes(preferred) ? preferred : null;
  const patternId = locked?.patternId ?? brainPick ?? fresh?.patternId ?? null;
  const focus = patternId ? { patternId, setAt: locked?.setAt ?? new Date(now).toISOString(), why: fresh?.patternId === patternId ? fresh : pickFocusFor(rows, games, patternId, now, rules) } : null;

  const trainingDays = new Set(log.filter(e => e.kind === "answer" && isoWeek(e.at) === week).map(e => localDay(e.at)));
  const focusAnswers = log.filter(e => e.kind === "answer" && isoWeek(e.at) === week && patternId && e.patternId === patternId);
  const weekGames = games.filter(g => isoWeek(g.startedAt) === week);
  const withMoments = new Set(rows.filter(r => r.patternId).map(r => r.gameId));
  const reviewable = weekGames.filter(g => withMoments.has(g.id));
  const reviewed = reviewable.filter(g => reviews[g.id]?.completedAt);
  const thoughts = Object.values(reviews).flatMap(r => Object.values(r.answers ?? {})).filter(a => a.thought);
  const thisWeek = thoughts.filter(a => isoWeek(a.at) === week);
  const before = thoughts.filter(a => isoWeek(a.at) !== week && Date.parse(a.at) >= now - (rules.baselineDays + 7) * DAY);

  return {
    version: PLAN_VERSION, week, focus,
    progress: patternId ? focusProgress({ rows, games, patternId, now, rules }) : null,
    commitments: {
      trainingDays: { done: trainingDays.size, target: rules.targetTrainingDays },
      focusDrills: { done: focusAnswers.length, correct: focusAnswers.filter(e => e.correct).length },
      reviews: { done: reviewed.length, total: reviewable.length },
      analyses: { done: thisWeek.length, target: rules.targetAnalyses },
    },
    thinking: { week: thinkingStats(thisWeek), before: thinkingStats(before) },
    rules: { recentDays: rules.recentDays, baselineDays: rules.baselineDays, minRecentDecisions: rules.minRecentDecisions, minBaselineDecisions: rules.minBaselineDecisions },
  };
}

function pickFocusFor(rows, games, patternId, now, rules) {
  const r = rate(rows, games, patternId, now - rules.focusWindowDays * DAY, now + DAY);
  return { patternId, errors: r.errors, decisions: r.decisions, per100: r.per100 };
}
