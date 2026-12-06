/**
 * "Where do I lose points": the player's own analysed decisions grouped by context (phase, clock, centre, kings,
 * colour) and compared with their own error rate. Pure read of the pattern analysis rows plus the clocks kept in
 * the raw PGN; it never runs the engine and stores nothing.
 */
import { CONTEXT_RULES, clocksFromPgn, contextsOf, summarizeContexts } from "../../shared/contexts/contexts.js";

/** Error positions of a weak context worth drilling as "find the move" cards. */
export const CONTEXT_PRACTICE = { maxPositionsPerContext: 12 };

export function createContextsService({ patterns, readRawPgns = () => [] }) {
  const clockCache = new Map();
  function clocksOf(game) {
    const plies = game.chess.movesUci.length;
    const cacheKey = `${game.id}|${game.fingerprint}|${(game.sources ?? []).map((s) => s.rawSha256).join(",")}`;
    if (clockCache.has(cacheKey)) return clockCache.get(cacheKey);
    let clocks = null;
    for (const pgn of readRawPgns(game)) { clocks = clocksFromPgn(pgn, plies); if (clocks) break; }
    if (clockCache.size > 5_000) clockCache.clear();
    clockCache.set(cacheKey, clocks);
    return clocks;
  }

  function decisions() {
    const games = new Map(patterns.personalGames().map((g) => [g.id, g]));
    const info = new Map();
    for (const game of games.values()) {
      const tc = game.timing?.timeControl ?? {};
      info.set(game.id, { color: game.players.playerResolution.playerColor, clocks: clocksOf(game),
        initialSec: tc.initialSeconds ?? null, incrementSec: tc.incrementSeconds ?? 0 });
    }
    return patterns.decisionRows().flatMap((row) => {
      const meta = info.get(row.gameId);
      return meta ? [{ ...row, contexts: contextsOf(row, meta) }] : [];
    });
  }

  function usualThreshold(rows) {
    const counts = new Map();
    for (const r of rows) { const t = r.lossThreshold ?? CONTEXT_RULES.lossCp; counts.set(t, (counts.get(t) ?? 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? CONTEXT_RULES.lossCp;
  }

  function summary() {
    const rows = decisions();
    const result = summarizeContexts(rows);
    const games = new Map(patterns.personalGames().map((g) => [g.id, g]));
    const withClock = new Set(rows.filter((r) => r.contexts.clock).map((r) => r.gameId)).size;
    const strip = ({ errorRows, ...rest }) => rest;
    const example = (r) => ({ gameId: r.gameId, moveNumber: r.moveNumber, ply: r.ply, lossCp: Number.isFinite(r.loss) ? r.loss : null,
      missedMate: r.patternId === "missed-mate", playedUci: r.moveUci, referenceSan: r.referenceSan ?? null,
      playedAt: games.get(r.gameId)?.timing?.startedAt ?? null });
    return {
      // The threshold shown is the one used for most of the player's moves (smaller for strong players).
      version: CONTEXT_RULES.id, rules: { ...CONTEXT_RULES, lossCp: usualThreshold(rows) },
      games: result.games, gamesWithClock: withClock, decisions: result.decisions, errors: result.errors, baseRate: result.baseRate,
      dimensions: result.dimensions.map((d) => ({ id: d.id, decisions: d.decisions, contexts: d.contexts.map(strip) })),
      weak: result.weak.map((c) => ({ ...strip(c),
        examples: c.errorRows.slice(0, 5).map(example),
        practicePositions: practiceFrom(c.errorRows).length })),
    };
  }

  function practiceFrom(rows) {
    return rows.filter((r) => r.referenceUci && r.referenceUci !== r.moveUci && r.fen).slice(0, CONTEXT_PRACTICE.maxPositionsPerContext);
  }

  /** Decisions to add as daily drill cards: the costliest errors of every current weak context. */
  function drillRows() {
    return summarizeContexts(decisions()).weak.flatMap((c) => practiceFrom(c.errorRows).map((row) => {
      const { contexts, ...rest } = row;
      return { ...rest, contextId: c.id };
    }));
  }

  return { summary, drillRows };
}
