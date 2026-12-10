/**
 * Training format by level: the mix of work changes with the player's level, not only the positions in it.
 *
 * The weekly focus and the position weights already adapt to the player's mistakes (shared/coach/brain.js). This
 * module adapts the *shape* of the week. Below about 1400, most games are decided by one- and two-move tactics, so
 * short tactics take most of the time. From about 1700 those cards pay off less and long calculation ("Cálculo
 * serio"), plans ("find the plan") and endgames take over. Even at the lowest band quick tactics are not the whole
 * week: there is always one plan card a day and one long-calculation session a week.
 *
 * Levels are on the Chess.com / over-the-board scale (shared/coach/level.js). Unknown level → the club band, which
 * is the closest to what everybody got before this module existed.
 */
import { CALC_RULES } from "../calculation/tree.js";
import { PLAN_RULES } from "../daily/plan.js";

export const FORMAT_VERSION = "training-format-v1";

/** Minutes a "find the plan" card is planned to take (its clock is 5 minutes). */
export const PLAN_CARD_MINUTES = 5;

/** Lichess themes that make a puzzle an endgame puzzle. */
export const ENDGAME_THEMES = ["endgame", "rookEndgame", "pawnEndgame", "bishopEndgame", "knightEndgame", "queenEndgame", "queenRookEndgame"];

/**
 * One row per band, lowest first. `from` is inclusive.
 * - quickCards: short tactics in the daily session (due reviews, own mistakes, puzzles), planned in `quickMinutes`;
 * - planCards: "find the plan" cards in the daily session (only when the player has strategic positions of their own);
 * - endgameShare: share of the day's new puzzles that are endgames;
 * - limitMs: clocks of the quick cards. Stronger players get more time: the clock is there to keep the drill honest,
 *   not to reward speed over the right calculation;
 * - calcPerWeek: "Cálculo serio" sessions in the week's plan;
 * - calcFirst: on a day the week still needs one, the coach recommends long calculation before the quick cards.
 */
export const FORMAT_BANDS = Object.freeze([
  Object.freeze({ id: "base", from: 0, quickCards: 20, quickMinutes: 15, maxNewOwn: 8, maxNewPuzzles: 12, planCards: 1, endgameShare: 0.1,
    limitMs: Object.freeze({ refutation: 30_000, "find-move": 45_000 }), calcPerWeek: 1, calcFirst: false }),
  Object.freeze({ id: "club", from: 1400, quickCards: 16, quickMinutes: 12, maxNewOwn: 8, maxNewPuzzles: 10, planCards: 2, endgameShare: 0.2,
    limitMs: Object.freeze({ refutation: 30_000, "find-move": 45_000 }), calcPerWeek: 2, calcFirst: false }),
  Object.freeze({ id: "advanced", from: 1700, quickCards: 10, quickMinutes: 10, maxNewOwn: 6, maxNewPuzzles: 6, planCards: 3, endgameShare: 0.35,
    limitMs: Object.freeze({ refutation: 45_000, "find-move": 75_000 }), calcPerWeek: 3, calcFirst: true }),
  Object.freeze({ id: "expert", from: 2000, quickCards: 8, quickMinutes: 8, maxNewOwn: 5, maxNewPuzzles: 5, planCards: 3, endgameShare: 0.4,
    limitMs: Object.freeze({ refutation: 60_000, "find-move": 90_000 }), calcPerWeek: 3, calcFirst: true }),
]);

const DEFAULT_BAND = "club";

export function formatBand(level) {
  if (!Number.isFinite(level)) return FORMAT_BANDS.find((b) => b.id === DEFAULT_BAND);
  return [...FORMAT_BANDS].reverse().find((b) => level >= b.from);
}

const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

/**
 * The player's training format.
 * @param {number|null} level player level (shared/coach/level.js)
 * @param {"typed"|"games"|null} source where the level comes from
 */
export function trainingFormat(level, source = null) {
  const known = Number.isFinite(level);
  const band = formatBand(level);
  const minutes = band.quickMinutes + band.planCards * PLAN_CARD_MINUTES;
  const days = PLAN_RULES.targetTrainingDays;
  const calcSessionMinutes = CALC_RULES.positionsPerSession * CALC_RULES.minutesPerPosition;
  // The planned week, in minutes. Endgames are part of the quick tactics (a share of the puzzles), not extra time.
  const week = { quick: days * band.quickMinutes, plans: days * band.planCards * PLAN_CARD_MINUTES, calc: band.calcPerWeek * calcSessionMinutes };
  const total = week.quick + week.plans + week.calc;
  const shares = { quick: pct(week.quick, total), plans: pct(week.plans, total) };
  shares.calc = 100 - shares.quick - shares.plans;
  return {
    version: FORMAT_VERSION,
    band: band.id,
    level: known ? Math.round(level) : null,
    levelSource: known ? (source ?? "games") : null,
    daily: {
      size: band.quickCards + band.planCards,
      quickCards: band.quickCards,
      maxNewOwn: band.maxNewOwn,
      maxNewPuzzles: band.maxNewPuzzles,
      maxNewStrategy: band.planCards,
      endgameShare: band.endgameShare,
      minutes,
    },
    limitMs: { ...band.limitMs, "find-plan": PLAN_CARD_MINUTES * 60_000 },
    calcPerWeek: band.calcPerWeek,
    calcFirst: band.calcFirst,
    week: { ...week, total, days, calcSessionMinutes },
    shares,
  };
}

/** Whether a puzzle card is an endgame puzzle. */
export function isEndgamePuzzle(card) {
  return Array.isArray(card?.themes) && card.themes.some((t) => ENDGAME_THEMES.includes(t));
}
