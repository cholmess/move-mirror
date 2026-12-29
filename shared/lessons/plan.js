/**
 * Which lesson the coach puts in today's training, if any, and how it shares the day with the quick cards.
 * One lesson at a time: a second one only starts while the first waits for its test. A lesson part takes the place
 * of part of the daily session (see lighterDay); it is never added on top of a full one.
 */

import { PLAN_CARD_MINUTES } from "../coach/format.js";

/** Minutes of lesson in a day before the coach says "enough for today". */
export const PART_MINUTES = 10;
/** Pieces lost or missed in recent games from which material safety comes first. */
export const MATERIAL_ERRORS = 3;
/** Analysed games from which "you do not need this lesson" can be said. */
export const MIN_GAMES = 10;
const RECENT_DAYS = 28;
/** Quick cards left on any day, enough to keep the habit. */
const MIN_CARDS = 2;
const IN_PROGRESS = ["baseline", "learn", "practice"];

/** What the player's recent games say about each lesson. */
export function lessonNeeds({ rows = [], games = [], now = Date.now() }) {
  const since = now - RECENT_DAYS * 86_400_000; const recent = new Set(games.filter((g) => Date.parse(g.startedAt) >= since).map((g) => g.id));
  const errors = (ids) => rows.filter((r) => ids.includes(r.patternId) && recent.has(r.gameId)).length;
  return { games: new Set(rows.map((r) => r.gameId)).size, pieces: errors(["piece-loss", "missed-capture"]) };
}

/** The next new lesson and why. Someone who is not losing pieces is not sent to the material lesson. */
function newLesson(fresh, needs) {
  const has = (id) => fresh.find((l) => l.id === id);
  const known = needs.games >= MIN_GAMES;
  if (has("material") && needs.pieces >= MATERIAL_ERRORS) return { lesson: has("material"), reason: "pieces", count: needs.pieces };
  if (has("material") && !known) return { lesson: has("material"), reason: "basics" };
  if (has("opposition")) return { lesson: has("opposition"), reason: "endgames" };
  return null;
}

/**
 * @param lessons summaries from the lesson service
 * @returns {null | { id, kind: "test"|"continue"|"new", reason, count?, minutes, started, done }}
 */
export function lessonToday(lessons, needs) {
  const part = (l, kind, extra = {}) => ({ id: l.id, kind, reason: kind, minutes: kind === "test" ? l.minutesLeft : Math.min(PART_MINUTES, l.minutesLeft), started: l.workedToday > 0, done: false, ...extra });
  const done = lessons.find((l) => l.doneToday);
  if (done) return { ...part(done, "continue"), done: true };
  const testing = lessons.find((l) => l.phase === "test") ?? lessons.find((l) => l.testReady);
  if (testing) return part(testing, "test");
  const open = lessons.find((l) => IN_PROGRESS.includes(l.phase));
  if (open) return part(open, "continue", { minutes: Math.max(1, Math.min(PART_MINUTES - open.workedToday, open.minutesLeft)) });
  const next = newLesson(lessons.filter((l) => l.phase === "start"), needs);
  return next ? part(next.lesson, "new", { reason: next.reason, ...(next.count ? { count: next.count } : {}) }) : null;
}

/**
 * The daily session on a day with a lesson part: the same mix in the minutes the lesson leaves, so the day is never
 * longer than usual. After a long part, such as a test, only a couple of quick cards are left.
 */
export function lighterDay(daily, lessonMinutes = PART_MINUTES) {
  const perCard = (daily.minutes - daily.maxNewStrategy * PLAN_CARD_MINUTES) / daily.quickCards;
  const minutes = Math.max(Math.ceil(MIN_CARDS * perCard), daily.minutes - lessonMinutes); const share = Math.min(1, minutes / daily.minutes);
  const quickFor = (plans) => Math.min(daily.quickCards, Math.floor((minutes - plans * PLAN_CARD_MINUTES) / perCard));
  let maxNewStrategy = Math.round(daily.maxNewStrategy * share);
  while (maxNewStrategy > 0 && quickFor(maxNewStrategy) < MIN_CARDS) maxNewStrategy--;
  const quickCards = quickFor(maxNewStrategy); const scale = (n) => Math.ceil((n ?? 0) * share);
  return { ...daily, minutes, quickCards, maxNewStrategy, size: quickCards + maxNewStrategy, maxNewOwn: scale(daily.maxNewOwn), maxNewPuzzles: scale(daily.maxNewPuzzles) };
}
