/**
 * One rule for repeats across training modes: spaced review belongs to the daily session; every other mode avoids
 * a position seen in the last SEEN_DAYS days, in any mode, unless the player picked it or nothing else is left.
 */
export const SEEN_DAYS = 14;

/** Same board, side to move, castling and en passant: move counters do not make a new position. */
export function positionKey(fen) { return String(fen).split(" ").slice(0, 4).join(" "); }

/** Bank puzzles are known by id, since a mode may show them before or after the opponent's setup move. */
export function puzzleKey(id) { return `puzzle:${id}`; }

/** Key → time (ms) of the latest sighting. Sightings with an unreadable date are ignored. */
export function latestSightings(entries, since = -Infinity) {
  const latest = new Map();
  for (const { key, at } of entries) {
    const time = Date.parse(at);
    if (!key || !Number.isFinite(time) || time < since) continue;
    if (time > (latest.get(key) ?? -Infinity)) latest.set(key, time);
  }
  return latest;
}
