/**
 * Opening families, recognised from the first moves (SAN) of a standard game.
 * Names are not taken from PGN headers: Chess.com only sends an ECO code, and Lichess names vary in detail.
 * Each family is a SAN prefix; the longest matching prefix wins. `*` matches any single move.
 */
export const OPENINGS_VERSION = "openings-v1";

/** @type {Array<{ id: string, line: string[] }>} */
export const FAMILIES = [
  // 1.e4 e5
  { id: "kings-pawn", line: ["e4", "e5"] },
  { id: "kings-knight", line: ["e4", "e5", "Nf3", "Nc6"] },
  { id: "scotch", line: ["e4", "e5", "Nf3", "Nc6", "d4"] },
  { id: "ruy-lopez", line: ["e4", "e5", "Nf3", "Nc6", "Bb5"] },
  { id: "italian", line: ["e4", "e5", "Nf3", "Nc6", "Bc4"] },
  { id: "two-knights", line: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"] },
  { id: "three-four-knights", line: ["e4", "e5", "Nf3", "Nc6", "Nc3"] },
  { id: "petrov", line: ["e4", "e5", "Nf3", "Nf6"] },
  { id: "philidor", line: ["e4", "e5", "Nf3", "d6"] },
  { id: "vienna", line: ["e4", "e5", "Nc3"] },
  { id: "bishops-opening", line: ["e4", "e5", "Bc4"] },
  { id: "kings-gambit", line: ["e4", "e5", "f4"] },
  { id: "center-game", line: ["e4", "e5", "d4"] },
  // 1.e4, other replies
  { id: "sicilian", line: ["e4", "c5"] },
  { id: "french", line: ["e4", "e6"] },
  { id: "caro-kann", line: ["e4", "c6"] },
  { id: "scandinavian", line: ["e4", "d5"] },
  { id: "modern-pirc", line: ["e4", "g6"] },
  { id: "modern-pirc", line: ["e4", "d6"] },
  { id: "alekhine", line: ["e4", "Nf6"] },
  { id: "nimzowitsch", line: ["e4", "Nc6"] },
  // 1.d4
  { id: "queens-pawn", line: ["d4"] },
  { id: "queens-gambit", line: ["d4", "d5", "c4"] },
  { id: "slav", line: ["d4", "d5", "c4", "c6"] },
  { id: "queens-gambit-declined", line: ["d4", "d5", "c4", "e6"] },
  { id: "queens-gambit-accepted", line: ["d4", "d5", "c4", "dxc4"] },
  { id: "london", line: ["d4", "*", "Bf4"] },
  { id: "london", line: ["d4", "*", "Nf3", "*", "Bf4"] },
  { id: "indian", line: ["d4", "Nf6", "c4"] },
  { id: "kings-indian", line: ["d4", "Nf6", "c4", "g6"] },
  { id: "dutch", line: ["d4", "f5"] },
  // Flank openings
  { id: "english", line: ["c4"] },
  { id: "reti", line: ["Nf3"] },
];

/** SAN without check, mate or annotation marks, so "Bb5+" matches "Bb5". */
export function normalizeSans(sans) {
  return (sans ?? []).map((san) => String(san).replace(/[+#!?]+$/, ""));
}

function matches(sans, line) {
  if (sans.length < line.length) return false;
  return line.every((move, i) => move === "*" || move === sans[i]);
}

/** Most specific family for a game's opening moves, or null. */
export function classifyFamily(rawSans) {
  const sans = normalizeSans(rawSans);
  let best = null;
  for (const family of FAMILIES) {
    if (matches(sans, family.line) && (!best || family.line.length > best.line.length)) best = family;
  }
  return best?.id ?? null;
}

/**
 * Broad group a player sees at move one:
 *  - as Black, White's first move ("1.d4");
 *  - as White, the player's first move and the opponent's reply ("1.e4 c5").
 */
export function firstMovesKey(rawSans, color) {
  const sans = normalizeSans(rawSans);
  if (color === "black") return sans[0] ? `1.${sans[0]}` : null;
  return sans[0] && sans[1] ? `1.${sans[0]} ${sans[1]}` : null;
}
