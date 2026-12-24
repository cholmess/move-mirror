/**
 * Builds today's session: due reviews first (own positions before puzzles), then new own mistakes,
 * then new puzzles weighted toward the player's recurrent patterns and near their rating.
 * Deterministic for a given seed so tests and reloads are stable.
 */
import { DAY_MS, isDue } from "./srs.js";
import { isEndgamePuzzle } from "../coach/format.js";
import { positionKey } from "../positions/seen.js";

export const SESSION_DEFAULTS = { size: 30, maxNewOwn: 8, maxNewOpening: 3, maxNewContext: 2, maxNewStrategy: 2, maxNewPuzzles: 15, minutes: 20 };

function rng(seed) {
  let s = 0; for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** One mistake can give two cards (punish it, avoid it). Days between them, so the first does not give away the second. */
export const SIBLING_DAYS = 7;

/**
 * Leaves out cards whose sibling (same own position, other task) was answered in the last SIBLING_DAYS days. The
 * card answered last keeps its own schedule, so a missed card still comes back the next day.
 */
export function withoutRecentSiblings(cards, now = Date.now()) {
  const answered = new Map();
  for (const c of cards) {
    if (c.source !== "own" || !c.state?.lastReviewedAt) continue;
    const key = positionKey(c.fen); const at = Date.parse(c.state.lastReviewedAt);
    if (at > (answered.get(key)?.at ?? -Infinity)) answered.set(key, { id: c.id, at });
  }
  return cards.filter(c => {
    const last = c.source === "own" ? answered.get(positionKey(c.fen)) : null;
    return !last || last.id === c.id || now - last.at >= SIBLING_DAYS * DAY_MS;
  });
}

/** Reviews due now, own positions first, at most one card per position. */
export function dueCards(cards, now = Date.now()) {
  const due = withoutRecentSiblings(cards, now).filter(c => c.state && isDue(c.state, now))
    .sort((a, b) => (a.source === b.source ? 0 : a.source === "own" ? -1 : 1) || Date.parse(a.state.due) - Date.parse(b.state.due));
  return onePerPosition(due);
}

function onePerPosition(cards, taken = new Set()) {
  return cards.filter(c => {
    if (c.source !== "own") return true;
    const key = positionKey(c.fen);
    if (taken.has(key)) return false;
    taken.add(key); return true;
  });
}

/**
 * @param {object} input
 * @param {Array} input.cards all known cards (with .state when already scheduled)
 * @param {(card: object) => boolean} input.waits new own cards to leave for another day (seen lately in another mode)
 * @param {Array} input.puzzles candidate puzzle cards not yet introduced
 * @param {Record<string, number>} input.patternWeights e.g. { "piece-loss": 59, "forcing-reply": 33 }
 * @param {number|null} input.rating player's current rating
 */
export function buildDailySession({ cards: allCards, waits = () => false, puzzles = [], patternWeights = {}, rating = null, now = Date.now(), seed = "", options = {} }) {
  const opts = { ...SESSION_DEFAULTS, ...options };
  const random = rng(seed || new Date(now).toISOString().slice(0, 10));
  const due = dueCards(allCards, now);
  // Positions already in today's session, so a second card for the same one waits.
  const taken = new Set(due.filter(c => c.source === "own").map(c => positionKey(c.fen)));
  const cards = withoutRecentSiblings(allCards, now).filter(c => !c.state && !taken.has(positionKey(c.fen)) && !waits(c));
  // Strategic positions keep a reserved slot or two, so a full queue of due reviews cannot squeeze them out.
  const strategyReserve = Math.min(opts.maxNewStrategy ?? 0, cards.filter(c => c.source === "own" && c.strategyTheme && !c.openingId && !c.contextId).length);
  // Short tactics are capped by the training format (shared/coach/format.js): when there are no plan cards, the
  // free slots stay empty instead of filling up with more quick cards.
  const quickRoom = Math.max(0, Math.min(opts.size - strategyReserve, opts.quickCards ?? Infinity));
  const picked = due.slice(0, quickRoom);

  const weight = id => (patternWeights[id] ?? 0) + 1;
  const freshOwn = onePerPosition(cards.filter(c => c.source === "own" && !c.openingId && !c.contextId && !c.strategyTheme)
    // Most recurrent pattern first; within it, refutation drills train the diagnosed weakness directly.
    .map(c => ({ c, tie: random() }))
    .sort((a, b) => weight(b.c.patternId) - weight(a.c.patternId) || (a.c.kind === b.c.kind ? 0 : a.c.kind === "refutation" ? -1 : 1) || a.tie - b.tie)
    .map(x => x.c), taken);
  const room = () => picked.length < quickRoom;
  for (const card of freshOwn.slice(0, opts.maxNewOwn)) if (room()) picked.push(card);
  // Opening positions get their own small quota so recurrent tactical patterns cannot crowd them out.
  const freshOpening = onePerPosition(cards.filter(c => c.source === "own" && c.openingId)
    .map(c => ({ c, tie: random() })).sort((a, b) => a.tie - b.tie).map(x => x.c), taken);
  for (const card of freshOpening.slice(0, opts.maxNewOpening)) if (room()) picked.push(card);
  // Errors from the player's weak contexts (phase, clock, centre...) get a small quota of their own too.
  const freshContext = onePerPosition(cards.filter(c => c.source === "own" && c.contextId && !c.openingId)
    .map(c => ({ c, tie: random() })).sort((a, b) => a.tie - b.tie).map(x => x.c), taken);
  for (const card of freshContext.slice(0, opts.maxNewContext)) if (room()) picked.push(card);
  // Quiet strategic positions ("find the plan"), with the week's strategic theme first when there is one.
  const freshStrategy = onePerPosition(cards.filter(c => c.source === "own" && c.strategyTheme && !c.openingId && !c.contextId)
    .map(c => ({ c, tie: random() })).sort((a, b) => (b.c.strategyTheme === opts.strategyFocus) - (a.c.strategyTheme === opts.strategyFocus) || a.tie - b.tie).map(x => x.c), taken);
  let pickedStrategy = 0;
  for (const card of freshStrategy.slice(0, opts.maxNewStrategy)) if (picked.length < opts.size) { picked.push(card); pickedStrategy++; }

  const target = rating ?? 1300;
  const scored = puzzles.map(p => ({ p, score: weight(p.patternId) / (1 + Math.abs((p.rating ?? target) - (target - 50)) / 150) * (0.5 + random()) }))
    .sort((a, b) => b.score - a.score);
  // Endgames get a share of the new puzzles that grows with the level (shared/coach/format.js), picked first.
  const endgameQuota = Math.round((opts.maxNewPuzzles ?? 0) * (opts.endgameShare ?? 0));
  const endgames = scored.filter(x => isEndgamePuzzle(x.p)).slice(0, endgameQuota);
  const chosen = new Set(endgames.map(x => x.p.id));
  let newPuzzles = 0, newEndgames = 0;
  for (const { p } of [...endgames, ...scored.filter(x => !chosen.has(x.p.id))]) {
    if (picked.length >= opts.size || picked.length - pickedStrategy >= quickRoom || newPuzzles >= opts.maxNewPuzzles) break;
    picked.push(p); newPuzzles++; if (isEndgamePuzzle(p)) newEndgames++;
  }
  // Interleave kinds so attention does not drift into one mode.
  const ref = picked.filter(c => c.kind === "refutation"), find = picked.filter(c => c.kind !== "refutation");
  const ordered = []; while (ref.length || find.length) { if (ref.length) ordered.push(ref.shift()); if (ref.length) ordered.push(ref.shift()); if (find.length) ordered.push(find.shift()); }
  return { cardIds: ordered.map(c => c.id), dueCount: due.length, newOwn: Math.min(freshOwn.length, opts.maxNewOwn), newOpening: Math.min(freshOpening.length, opts.maxNewOpening), newContext: Math.min(freshContext.length, opts.maxNewContext), newStrategy: Math.min(freshStrategy.length, opts.maxNewStrategy), newPuzzles, newEndgames, minutes: opts.minutes };
}

/** Rating used to pick puzzles: the player's rating in their most recent game, when known. */
export function latestRating(games) {
  const sorted = [...games].filter(g => g.rating).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  return sorted[0]?.rating ?? null;
}
