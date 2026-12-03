/**
 * Opening gaps: groups of the player's games where they leave the opening clearly worse than usual.
 *
 * Measure: the engine evaluation, from the player's side, of the position before their 13th move
 * (the same position the pattern analysis evaluates). It includes the opponent's mistakes, so it answers
 * "how do I usually come out of this opening", not "how accurately did I play it".
 *
 * A group is a gap only when the sample supports it:
 *  - at least MIN_GAMES games and MIN_BAD clearly worse ones (eval <= BAD_EVAL_CP);
 *  - a bad-position rate of at least MIN_RATE and at least MIN_EXCESS above the player's own rate with that colour.
 * Labels describe the player's games; they are not a probability that the opening is the cause of losses.
 */
import { classifyFamily, firstMovesKey } from "./families.js";

export const GAP_RULES = { id: "opening-gap-v1", minGames: 8, minBad: 3, badEvalCp: -150, minRate: 0.3, minExcess: 0.12, evalClipCp: 1000, decisionIndex: 12 };

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function stats(games, rules) {
  const evals = games.map((g) => g.evalCp);
  const bad = evals.filter((v) => v <= rules.badEvalCp).length;
  const wins = games.filter((g) => g.outcome === "win").length;
  const draws = games.filter((g) => g.outcome === "draw").length;
  return {
    n: games.length, bad, badRate: games.length ? bad / games.length : 0, medianEvalCp: median(evals),
    wins, draws, losses: games.length - wins - draws,
    scorePct: games.length ? Math.round((100 * (wins + draws / 2)) / games.length) : null,
  };
}

/**
 * @param {Array<{ gameId: string, color: "white"|"black", sans: string[], evalCp: number, outcome: "win"|"draw"|"loss" }>} records
 *   games with a verified evaluation
 */
export function summarizeOpenings(records, rules = GAP_RULES) {
  const games = records.map((r) => ({ ...r, evalCp: Math.max(-rules.evalClipCp, Math.min(rules.evalClipCp, r.evalCp)),
    firstKey: firstMovesKey(r.sans, r.color), familyId: classifyFamily(r.sans) }));
  const byColor = {};
  for (const color of ["white", "black"]) byColor[color] = stats(games.filter((g) => g.color === color), rules);

  const buckets = new Map();
  const add = (key, base, game) => { if (!buckets.has(key)) buckets.set(key, { ...base, games: [] }); buckets.get(key).games.push(game); };
  for (const g of games) {
    if (g.firstKey) add(`${g.color}|first|${g.firstKey}`, { color: g.color, level: "first", id: g.firstKey }, g);
    if (g.familyId) add(`${g.color}|family|${g.familyId}`, { color: g.color, level: "family", id: g.familyId }, g);
  }

  const groups = [...buckets.values()].map(({ games: list, ...base }) => {
    const s = stats(list, rules);
    const baseRate = byColor[base.color].badRate;
    const isGap = s.n >= rules.minGames && s.bad >= rules.minBad && s.badRate >= rules.minRate && s.badRate - baseRate >= rules.minExcess;
    // Most common first-move group of a family, so a family gap can be shown under its first-move gap.
    const parents = new Map();
    for (const g of list) parents.set(g.firstKey, (parents.get(g.firstKey) ?? 0) + 1);
    const parentKey = base.level === "family" ? [...parents.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null : null;
    return { ...base, ...s, colorBadRate: baseRate, excessBad: s.bad - s.n * baseRate, isGap, parentKey,
      gameIds: list.map((g) => g.gameId), badGameIds: list.filter((g) => g.evalCp <= rules.badEvalCp).map((g) => g.gameId) };
  }).sort((a, b) => b.n - a.n);

  const firstGaps = new Map(groups.filter((g) => g.isGap && g.level === "first").map((g) => [`${g.color}|${g.id}`, { ...g, children: [] }]));
  const standalone = [];
  for (const g of groups.filter((x) => x.isGap && x.level === "family")) {
    const parent = firstGaps.get(`${g.color}|${g.parentKey}`);
    if (parent) parent.children.push(g); else standalone.push({ ...g, children: [] });
  }
  const gaps = [...firstGaps.values(), ...standalone].sort((a, b) => b.excessBad - a.excessBad);
  return { rules, games: games.length, byColor, groups, gaps };
}
