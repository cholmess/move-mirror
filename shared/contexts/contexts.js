/**
 * Where the player loses points: their own analysed decisions grouped by the situation they were played in
 * (phase, clock, centre, kings, colour), each compared with the player's own error rate.
 *
 * Measure: the share of the player's decisions that lost at least LOSS_THRESHOLD centipawns (smaller for strong players,
 * see shared/coach/level.js; the threshold used is stored on each row) or missed a mate,
 * the same "costly move" the pattern analysis uses. Contexts overlap (low clock usually means a late phase too),
 * so a weak spot describes where errors happen, not why.
 *
 * A context is a weak spot only when the sample supports it:
 *  - at least MIN_DECISIONS decisions from at least MIN_GAMES games, and at least MIN_ERRORS errors;
 *  - an error rate at least MIN_RATIO times the player's own rate and at least MIN_EXCESS above it.
 * Contexts below the sample minimum are reported as "few games" and never diagnosed.
 */
import { Chess } from "chess.js";
import { LOSS_THRESHOLD } from "../patterns/catalog.js";

export const CONTEXT_RULES = { id: "context-weak-v1", lossCp: LOSS_THRESHOLD, minDecisions: 30, minGames: 5, minErrors: 5,
  minRatio: 1.4, minExcess: 0.03, openingMaxMove: 12, lowClockSec: 120, midClockSec: 300, fastMoveSec: 5 };

/** Dimensions in display order, with their contexts. */
export const DIMENSIONS = [
  { id: "phase", contexts: ["opening", "middlegame", "endgame"] },
  { id: "clock", contexts: ["clock-plenty", "clock-short", "clock-low"] },
  { id: "speed", contexts: ["move-fast", "move-thought"] },
  { id: "center", contexts: ["center-open", "center-closed"] },
  { id: "kings", contexts: ["kings-same", "kings-opposite", "king-center"] },
  { id: "color", contexts: ["white", "black"] },
];

export function isError(row, rules = CONTEXT_RULES) {
  // Unclear verdicts (shared/evaluation/clarity.js) are not errors.
  if (row.unclear) return false;
  return row.patternId === "missed-mate" || (Number.isFinite(row.loss) && row.loss >= (row.lossThreshold ?? rules.lossCp));
}

/** Seconds from a "H:MM:SS(.s)" or "M:SS" clock. */
export function clockSeconds(text) {
  const parts = String(text).split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

/** Remaining clock after each ply, from `[%clk ...]` comments. Null unless every ply has one. */
export function clocksFromPgn(pgn, plies) {
  const values = [...String(pgn ?? "").matchAll(/\[%clk\s+([0-9:.]+)\]/g)].map((m) => clockSeconds(m[1]));
  if (!plies || values.length < plies || values.some((v) => v === null)) return null;
  return values.slice(0, plies);
}

function wing(square) {
  const file = square[0];
  return "abc".includes(file) ? "queen" : "gh".includes(file) ? "king" : "center";
}
function kingSquares(fen) {
  const chess = new Chess(fen); const out = {};
  for (const row of chess.board()) for (const p of row) if (p?.type === "k") out[p.color] = p.square;
  return out;
}

/**
 * Context of every dimension for one decision. `clocks` are the remaining seconds after each ply of the game
 * (or null), `initialSec` the starting clock and `incrementSec` the increment.
 */
export function contextsOf(row, { color, clocks = null, initialSec = null, incrementSec = 0 } = {}, rules = CONTEXT_RULES) {
  const out = {};
  const endgame = Boolean(row.context?.endgame);
  out.phase = row.moveNumber <= rules.openingMaxMove ? "opening" : endgame ? "endgame" : "middlegame";
  out.color = color;
  if (row.context) out.center = row.context.closed ? "center-closed" : "center-open";
  // Kings only matter once both sides could have castled and before kings become active pieces in the endgame.
  if (out.phase === "middlegame" && row.fen) {
    const kings = kingSquares(row.fen);
    const me = color === "white" ? "w" : "b", them = me === "w" ? "b" : "w";
    if (kings[me] && kings[them]) {
      const mine = wing(kings[me]), theirs = wing(kings[them]);
      if (mine === "center") out.kings = "king-center";
      else if (theirs !== "center") out.kings = mine === theirs ? "kings-same" : "kings-opposite";
    }
  }
  if (clocks && Number.isFinite(row.ply) && row.ply >= 1 && row.ply <= clocks.length) {
    const before = row.ply >= 3 ? clocks[row.ply - 3] : initialSec;
    const after = clocks[row.ply - 1];
    if (Number.isFinite(before)) {
      out.clock = before < rules.lowClockSec ? "clock-low" : before < rules.midClockSec ? "clock-short" : "clock-plenty";
      // Opening moves are often played fast from memory, so speed is only judged after the opening.
      if (out.phase !== "opening" && Number.isFinite(after)) {
        const spent = before + (incrementSec ?? 0) - after;
        out.speed = spent < rules.fastMoveSec ? "move-fast" : "move-thought";
      }
    }
  }
  return out;
}

/**
 * @param {Array<object>} decisions pattern rows with `contexts` (from contextsOf) and `gameId`
 */
export function summarizeContexts(decisions, rules = CONTEXT_RULES) {
  const total = decisions.length;
  const errors = decisions.filter((d) => isError(d, rules));
  const baseRate = total ? errors.length / total : 0;
  const dimensions = DIMENSIONS.map((dim) => {
    const covered = decisions.filter((d) => d.contexts?.[dim.id]);
    const contexts = dim.contexts.map((id) => {
      const rows = covered.filter((d) => d.contexts[dim.id] === id);
      const bad = rows.filter((d) => isError(d, rules));
      const games = new Set(rows.map((d) => d.gameId)).size;
      const rate = rows.length ? bad.length / rows.length : 0;
      const enough = rows.length >= rules.minDecisions && games >= rules.minGames;
      const isWeak = enough && bad.length >= rules.minErrors && rate >= baseRate * rules.minRatio && rate - baseRate >= rules.minExcess;
      return { id, dimension: dim.id, decisions: rows.length, games, errors: bad.length, rate,
        ratio: baseRate > 0 ? rate / baseRate : null, errorShare: errors.length ? bad.length / errors.length : 0,
        lowSample: !enough, isWeak,
        // Avoidable excess: errors above what the player's own rate would predict for this many decisions.
        excessErrors: bad.length - rows.length * baseRate,
        errorRows: bad.sort((a, b) => (b.loss ?? 10_000) - (a.loss ?? 10_000)) };
    });
    return { id: dim.id, decisions: covered.length, contexts };
  });
  const weak = dimensions.flatMap((d) => d.contexts.filter((c) => c.isWeak)).sort((a, b) => b.excessErrors - a.excessErrors);
  return { rules, decisions: total, errors: errors.length, baseRate, games: new Set(decisions.map((d) => d.gameId)).size, dimensions, weak };
}
