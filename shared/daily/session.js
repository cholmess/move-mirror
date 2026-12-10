/**
 * Builds today's session: due reviews first (own positions before puzzles), then new own mistakes,
 * then new puzzles weighted toward the player's recurrent patterns and near their rating.
 * Deterministic for a given seed so tests and reloads are stable.
 */
import { isDue } from "./srs.js";
import { isEndgamePuzzle } from "../coach/format.js";

export const SESSION_DEFAULTS = { size: 30, maxNewOwn: 8, maxNewOpening: 3, maxNewContext: 2, maxNewStrategy: 2, maxNewPuzzles: 15, minutes: 20 };

function rng(seed) {
  let s = 0; for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/**
 * @param {object} input
 * @param {Array} input.cards all known cards (with .state when already scheduled)
 * @param {Array} input.puzzles candidate puzzle cards not yet introduced
 * @param {Record<string, number>} input.patternWeights e.g. { "piece-loss": 59, "forcing-reply": 33 }
 * @param {number|null} input.rating player's current rating
 */
export function buildDailySession({ cards, puzzles = [], patternWeights = {}, rating = null, now = Date.now(), seed = "", options = {} }) {
  const opts = { ...SESSION_DEFAULTS, ...options };
  const random = rng(seed || new Date(now).toISOString().slice(0, 10));
  const scheduled = cards.filter(c => c.state);
  const due = scheduled.filter(c => isDue(c.state, now))
    .sort((a, b) => (a.source === b.source ? 0 : a.source === "own" ? -1 : 1) || Date.parse(a.state.due) - Date.parse(b.state.due));
  // Strategic positions keep a reserved slot or two, so a full queue of due reviews cannot squeeze them out.
  const strategyReserve = Math.min(opts.maxNewStrategy ?? 0, cards.filter(c => !c.state && c.source === "own" && c.strategyTheme && !c.openingId && !c.contextId).length);
  // Short tactics are capped by the training format (shared/coach/format.js): when there are no plan cards, the
  // free slots stay empty instead of filling up with more quick cards.
  const quickRoom = Math.max(0, Math.min(opts.size - strategyReserve, opts.quickCards ?? Infinity));
  const picked = due.slice(0, quickRoom);

  const weight = id => (patternWeights[id] ?? 0) + 1;
  const freshOwn = cards.filter(c => !c.state && c.source === "own" && !c.openingId && !c.contextId && !c.strategyTheme)
    // Most recurrent pattern first; within it, refutation drills train the diagnosed weakness directly.
    .map(c => ({ c, tie: random() }))
    .sort((a, b) => weight(b.c.patternId) - weight(a.c.patternId) || (a.c.kind === b.c.kind ? 0 : a.c.kind === "refutation" ? -1 : 1) || a.tie - b.tie)
    .map(x => x.c);
  const room = () => picked.length < quickRoom;
  for (const card of freshOwn.slice(0, opts.maxNewOwn)) if (room()) picked.push(card);
  // Opening positions get their own small quota so recurrent tactical patterns cannot crowd them out.
  const freshOpening = cards.filter(c => !c.state && c.source === "own" && c.openingId)
    .map(c => ({ c, tie: random() })).sort((a, b) => a.tie - b.tie).map(x => x.c);
  for (const card of freshOpening.slice(0, opts.maxNewOpening)) if (room()) picked.push(card);
  // Errors from the player's weak contexts (phase, clock, centre...) get a small quota of their own too.
  const freshContext = cards.filter(c => !c.state && c.source === "own" && c.contextId && !c.openingId)
    .map(c => ({ c, tie: random() })).sort((a, b) => a.tie - b.tie).map(x => x.c);
  for (const card of freshContext.slice(0, opts.maxNewContext)) if (room()) picked.push(card);
  // Quiet strategic positions ("find the plan"), with the week's strategic theme first when there is one.
  const freshStrategy = cards.filter(c => !c.state && c.source === "own" && c.strategyTheme && !c.openingId && !c.contextId)
    .map(c => ({ c, tie: random() })).sort((a, b) => (b.c.strategyTheme === opts.strategyFocus) - (a.c.strategyTheme === opts.strategyFocus) || a.tie - b.tie).map(x => x.c);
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
