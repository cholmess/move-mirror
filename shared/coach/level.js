/**
 * The player's level, so the coach is calibrated for a 2100 as well as for a 1300.
 *
 * Ratings from different places are not the same number. Everything here is expressed on one scale, the
 * "level": a Chess.com / over-the-board style rating. Lichess game ratings run higher, and Lichess puzzle
 * ratings are on the Lichess scale. The offsets are deliberate approximations for club ratings.
 */
import { LOSS_THRESHOLD } from "../patterns/catalog.js";

export const LEVEL_RULES = Object.freeze({
  id: "player-level-v1",
  lichessOffset: 250,      // Lichess rating ≈ Chess.com / OTB rating + 250 at club level
  recentGames: 10,         // level = median of the player's ratings in their last 10 rated games
  strongFrom: 1800,        // from here an error is a smaller loss: strong players lose to inaccuracies
  strongLossCp: 80,
  deepFrom: 1900,          // from here quiet inaccuracies are confirmed with the deep engine budget
  deepBand: [50, 300],     // the band where that happens (strategic inaccuracies, see shared/strategy)
});

/** Where a game's ratings come from. Manual (over-the-board) games and unknown sources count as OTB. */
export function ratingPlatform(game) {
  const where = `${game?.metadata?.site ?? ""} ${game?.metadata?.url ?? ""}`.toLowerCase();
  if (where.includes("lichess")) return "lichess";
  if (where.includes("chess.com")) return "chess_com";
  return "otb";
}

/** A rating from a platform, on the level scale. */
export function toLevel(rating, platform) {
  const r = Number(rating);
  if (!Number.isFinite(r) || r <= 0) return null;
  return platform === "lichess" ? r - LEVEL_RULES.lichessOffset : r;
}

/** The player's own rating in one canonical game, on the level scale, or null. */
export function gameLevel(game) {
  const color = game?.players?.playerResolution?.playerColor;
  if (color !== "white" && color !== "black") return null;
  return toLevel(game.players[color]?.rating, ratingPlatform(game));
}

/**
 * The player's level: the rating they typed in onboarding when there is one, otherwise the median of their
 * last rated games. Null when nothing is known.
 * @param {Array<{ startedAt?: string, level?: number|null }>} games level per game, any order
 */
export function playerLevel(games = [], approxRating = null) {
  const typed = Number(approxRating);
  if (Number.isFinite(typed) && typed > 0) return Math.round(typed);
  const recent = games.filter((g) => Number.isFinite(g?.level))
    .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")))
    .slice(0, LEVEL_RULES.recentGames).map((g) => g.level).sort((a, b) => a - b);
  if (!recent.length) return null;
  const mid = Math.floor(recent.length / 2);
  return Math.round(recent.length % 2 ? recent[mid] : (recent[mid - 1] + recent[mid]) / 2);
}

/** Puzzle ratings are on the Lichess scale. */
export function puzzleTarget(level) {
  return Number.isFinite(level) ? level + LEVEL_RULES.lichessOffset : null;
}

/** Centipawns a move must lose to count as an error, for a player of this level. */
export function lossThresholdFor(level) {
  return Number.isFinite(level) && level >= LEVEL_RULES.strongFrom ? LEVEL_RULES.strongLossCp : LOSS_THRESHOLD;
}

/** Whether quiet inaccuracies of this player are confirmed with the deep engine budget. */
export function deepStrategicFor(level) {
  return Number.isFinite(level) && level >= LEVEL_RULES.deepFrom;
}
