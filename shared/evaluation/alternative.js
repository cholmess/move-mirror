/**
 * Is a move that is not the puzzle's own just as good? A puzzle line is one good answer, not always the only one, so
 * a different move is checked with the engine before it counts as wrong (daily puzzles and the level exam).
 *
 * The position after each move is searched with the same budget and both scores are read from the solver's side.
 * The played move counts when it loses no more than `marginCp` against the puzzle's move (`largeRatio` of the score
 * when the advantage is bigger, where the engine's numbers are coarser), or when it also forces mate, even if slower.
 * A move that passes is compared once more with the end of the puzzle line: when the line wins more than the search
 * saw at its start, the line is right and the search was short-sighted. Version: puzzle-alternative-v1.
 */
import { Chess } from "chess.js";
import { worsensMateSequence } from "./classify.js";

export const ALTERNATIVE_RULES = Object.freeze({
  id: "puzzle-alternative-v1", nodes: 500_000, marginCp: 50, largeRatio: 0.1,
  // The end of the line replaces the first search only when it is this much better.
  horizonCp: 100,
  // Past this the line is simply winning; a distant mate found at its end must not ask the played move for a mate.
  winningCp: 1000,
});

const MATED = { cp: null, mate: 1, numeric: 99_999 };
const DRAWN = { cp: 0, mate: null, numeric: 0 };
const isScore = (s) => Boolean(s) && (Number.isFinite(s.mate) || Number.isFinite(s.cp));
const make = (cp, mate) => ({ cp, mate, numeric: mate === null ? cp : (mate > 0 ? 100_000 : -100_000) - mate });

/** Score of a position for `color`; null when the engine gave none. */
async function scoreFor(chess, color, analyse, nodes) {
  if (chess.isCheckmate()) return chess.turn() === color ? { cp: null, mate: -1, numeric: -99_999 } : MATED;
  if (chess.isGameOver()) return DRAWN;
  const out = await analyse(chess.fen(), { multiPv: 1, nodes });
  const line = out?.lines?.[0]; const score = line?.score;
  if (!line?.firstMoveUci || !isScore(score)) return null;
  const sign = chess.turn() === color ? 1 : -1;
  return Number.isFinite(score.mate) ? make(null, sign * score.mate) : make(sign * score.cp, null);
}

/** Whether `played` is as good as `book`, both from the solver's side. */
export function asGoodAs(book, played, rules = ALTERNATIVE_RULES) {
  if (worsensMateSequence(book, played)) return false;
  return book.numeric - played.numeric <= Math.max(rules.marginCp, book.mate === null ? book.numeric * rules.largeRatio : 0);
}

/**
 * @param {object} input
 * @param {string} input.fen position the solver moves in
 * @param {string} input.playedUci legal move, different from line[0]
 * @param {string[]} input.line the puzzle line from this position on
 * @param {(fen: string, options: { multiPv: number, nodes: number }) => Promise<{ lines: object[] }>} input.analyse
 * @returns {Promise<{ verified: boolean, accepted: boolean }>} verified is false when the engine gave no answer
 */
export async function checkAlternative({ fen, playedUci, line, analyse, rules = ALTERNATIVE_RULES }) {
  const unverified = { verified: false, accepted: false };
  if (!analyse) return unverified;
  const color = new Chess(fen).turn();
  const after = (ucis) => {
    const chess = new Chess(fen);
    for (const u of ucis) chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    return chess;
  };
  try {
    const played = await scoreFor(after([playedUci]), color, analyse, rules.nodes);
    const book = played && await scoreFor(after(line.slice(0, 1)), color, analyse, rules.nodes);
    if (!played || !book) return unverified;
    if (!asGoodAs(book, played, rules)) return { verified: true, accepted: false };
    if (line.length === 1 || book.mate !== null || (played.mate ?? 0) > 0) return { verified: true, accepted: true };
    const last = after(line);
    const end = await scoreFor(last, color, analyse, rules.nodes);
    if (!end) return unverified;
    if (last.isCheckmate()) return { verified: true, accepted: asGoodAs(end, played, rules) };
    const endCp = Math.max(-rules.winningCp, Math.min(rules.winningCp, end.numeric));
    const better = endCp >= book.numeric + rules.horizonCp ? make(endCp, null) : book;
    return { verified: true, accepted: asGoodAs(better, played, rules) };
  } catch { return unverified; }
}
