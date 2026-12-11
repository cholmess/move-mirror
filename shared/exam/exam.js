/**
 * Level exam ("Examen de nivel"): to graduate a level, the player proves it in one sitting.
 *
 * An exam for level L (Chess.com / over-the-board scale, shared/coach/level.js) has three parts:
 *  - long tactics from the Lichess bank at about L's puzzle rating. The higher the level, the longer the line:
 *    2 moves of the player's own at 1000-1200, 3 from 1400, 4 from 2000 (the bank keeps lines of up to 4);
 *  - one endgame puzzle, which has to be solved;
 *  - one defence: a hard position (a Lichess "defensiveMove" puzzle, checked by the engine to be holdable)
 *    played out against Stockfish for a number of moves. It is held when the evaluation never falls more than
 *    a margin below where it started.
 * Passing takes all of it with at most one tactic missed. A failed level can be taken again after a few days,
 * with new positions each time, so that it cannot be passed by memorising.
 */
import { Chess } from "chess.js";
import { PATTERN_THEMES } from "../daily/puzzles.js";
import { ENDGAME_THEMES } from "../coach/format.js";
import { LEVEL_RULES } from "../coach/level.js";

export const EXAM_VERSION = "level-exam-v1";

export const EXAM_RULES = Object.freeze({
  id: EXAM_VERSION,
  levels: Object.freeze([1000, 1200, 1400, 1600, 1800, 2000, 2200]),
  tactics: 8,
  tacticFailsAllowed: 1,
  cooldownDays: 3,
  // Clock of a puzzle: a base plus a minute per move of the player's own. Running out counts as a miss.
  baseSeconds: 45,
  secondsPerMove: 60,
  // The defence position must be holdable but not comfortable, from the defender's view.
  defenseRange: Object.freeze([-220, 120]),
  // "Only move" feel: the best defence is at least this much better than the second one.
  defenseOnlyMoveGap: 120,
  defenseCandidates: 8,
});

/** What an exam for this level asks for. */
export function examSpec(level) {
  if (!EXAM_RULES.levels.includes(level)) throw new Error("invalid_level");
  const ownMoves = level >= 2000 ? 4 : level >= 1400 ? 3 : 2;
  const target = level + LEVEL_RULES.lichessOffset;
  return {
    level,
    // Puzzle ratings are on the Lichess scale. The window sits a little above the level: an exam, not a drill.
    rating: { target, min: target - 50, max: target + 250 },
    ownMoves,
    endgameOwnMoves: Math.max(2, ownMoves - 1),
    tactics: EXAM_RULES.tactics,
    tacticFailsAllowed: EXAM_RULES.tacticFailsAllowed,
    defense: {
      moves: level >= 2000 ? 12 : level >= 1800 ? 10 : level >= 1400 ? 8 : 6,
      // How far below the starting evaluation the defender may fall (centipawns) before the position counts as lost.
      margin: level >= 1800 ? 100 : level >= 1400 ? 150 : 200,
    },
  };
}

/** Moves of the player's own in a Lichess puzzle (moves[0] is the opponent's setup move). */
export const ownMovesOf = (p) => Math.ceil((p.moves.length - 1) / 2);
export const isEndgame = (p) => p.themes.some((t) => ENDGAME_THEMES.includes(t));
const group = (p) => Object.entries(PATTERN_THEMES).find(([, list]) => list.some((t) => p.themes.includes(t)))?.[0] ?? "other";

/** Seeded shuffle (mulberry32) so tests are stable and each exam gets its own draw. */
export function shuffle(list, seed) {
  let a = (Number(seed) >>> 0) || 1;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/**
 * Picks puzzles in the rating window with lines at least `ownMoves` long. When the bank does not have enough,
 * the window is widened first and the length relaxed by one move last; `relaxed` says so.
 * At most two puzzles of the same pattern group, so one exam is not eight forks.
 */
export function pickPuzzles(rows, { count, rating, ownMoves, filter = () => true, used = new Set(), seed = 1 }) {
  const steps = [
    { min: rating.min, max: rating.max, own: ownMoves },
    { min: rating.min - 150, max: rating.max + 150, own: ownMoves },
    { min: rating.min - 300, max: rating.max + 300, own: ownMoves },
    { min: rating.min - 300, max: rating.max + 300, own: Math.max(1, ownMoves - 1) },
  ];
  const picked = []; const ids = new Set(); const perGroup = {};
  let relaxed = false;
  for (const [i, s] of steps.entries()) {
    if (picked.length >= count) break;
    if (i > 0) relaxed = true;
    const pool = shuffle(rows.filter((p) => !ids.has(p.id) && !used.has(p.id) && p.rating >= s.min && p.rating <= s.max && ownMovesOf(p) >= s.own && filter(p)), seed + i);
    for (const cap of [2, Infinity]) {
      for (const p of pool) {
        if (picked.length >= count) break;
        if (ids.has(p.id)) continue;
        const g = group(p);
        if ((perGroup[g] ?? 0) >= cap) continue;
        picked.push(p); ids.add(p.id); perGroup[g] = (perGroup[g] ?? 0) + 1;
      }
    }
  }
  return { picked, relaxed: relaxed && picked.length > 0 };
}

/** Candidates for the defence: "defensiveMove" puzzles, the position after the opponent's setup move. */
export function defenseCandidates(rows, { rating, used = new Set(), seed = 1, count = EXAM_RULES.defenseCandidates }) {
  const ok = (p, widen) => p.themes.includes("defensiveMove") && !used.has(p.id) && p.rating >= rating.min - widen && p.rating <= rating.max + widen;
  for (const widen of [0, 200, 500, 2000]) {
    const pool = shuffle(rows.filter((p) => ok(p, widen)), seed);
    if (pool.length) return pool.slice(0, count);
  }
  return [];
}

/** Whether the engine's view of a candidate makes a good defence test. `lines` are from the defender's view. */
export function judgeDefense(lines) {
  const [best, second] = lines;
  if (!best || !Number.isFinite(best.score)) return { ok: false, onlyMove: false };
  const [lo, hi] = EXAM_RULES.defenseRange;
  const ok = best.score >= lo && best.score <= hi;
  const onlyMove = ok && (!second || !Number.isFinite(second.score) || best.score - second.score >= EXAM_RULES.defenseOnlyMoveGap);
  return { ok, onlyMove };
}

/** The lowest evaluation the defender may reach and still be holding. */
export function defenseFloor(startEval, margin) {
  return Math.min(startEval, 0) - margin;
}

/** Puzzle clock in milliseconds. */
export function puzzleLimitMs(p) {
  return (EXAM_RULES.baseSeconds + EXAM_RULES.secondsPerMove * ownMovesOf(p)) * 1000;
}

/** The exam's outcome from its items' results: "passed", "failed" or null while it can still go either way. */
export function examOutcome(items, spec) {
  const tactics = items.filter((i) => i.kind === "tactic");
  const tacticFails = tactics.filter((i) => i.result === "failed").length;
  const otherFail = items.some((i) => i.kind !== "tactic" && i.result === "failed");
  if (tacticFails > spec.tacticFailsAllowed || otherFail) return "failed";
  if (items.every((i) => i.result)) return "passed";
  return null;
}

/** Level the player has graduated: the highest passed exam. */
export function graduatedLevel(sessions) {
  const passed = sessions.filter((s) => s.outcome === "passed").map((s) => s.level);
  return passed.length ? Math.max(...passed) : null;
}

/** The exam the coach suggests: the first level above the player's level that is not passed yet. */
export function recommendedLevel(level, sessions) {
  const passed = new Set(sessions.filter((s) => s.outcome === "passed").map((s) => s.level));
  const base = Number.isFinite(level) ? level : 1100;
  return EXAM_RULES.levels.find((l) => l > base && !passed.has(l)) ?? EXAM_RULES.levels.find((l) => !passed.has(l)) ?? null;
}

/** When a failed level can be taken again (ISO), or null. */
export function cooldownUntil(sessions, level, now) {
  const last = sessions.filter((s) => s.level === level && s.finishedAt).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt)).at(-1);
  if (!last || last.outcome !== "failed") return null;
  const until = Date.parse(last.finishedAt) + EXAM_RULES.cooldownDays * 86_400_000;
  return until > now ? new Date(until).toISOString() : null;
}

export function applyUci(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

export function sanLine(fen, ucis) {
  const chess = new Chess(fen); const out = [];
  for (const u of ucis) { const m = applyUci(chess, u); if (!m) break; out.push(m.san); }
  return out;
}
