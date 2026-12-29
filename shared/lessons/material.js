/**
 * Second complete lesson: material safety. Three questions before each move: what do they threaten, is something
 * really free, and what does my move leave behind. This file holds the board facts behind each question (attackers
 * and defenders, played out on the square); scripts/build-material-lesson.mjs also checks every bank position with
 * Stockfish and stores which moves lose material, so an exercise accepts any move that keeps it.
 */
import { Chess } from "chess.js";
import { PIECE_VALUE, THREAT_GAIN, exchangeGain, passTurn, winningMoves } from "../sparring/threats.js";

export const FAMILIES = Object.freeze(["threat", "take", "leave"]);
/** The answer when nothing is lost or won. */
export const NONE = "none";

const other = (c) => (c === "w" ? "b" : "w");
export const toMove = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const uciOf = (m) => `${m.from}${m.to}${m.promotion ?? ""}`;
export const sanOf = (fen, uci) => { try { return new Chess(fen).move(toMove(uci)).san; } catch { return null; } };
const pieces = (chess, color) => chess.board().flat().filter((p) => p && p.color === color);
const onlySquares = (moves) => [...new Set(moves.filter((m) => m.kind === "piece").map((m) => m.square))];

/** What the opponent would win if the player passed. `mate` and promotions are other lessons. */
export function threatened(fen) {
  const passed = passTurn(fen);
  if (!passed) return null;
  const won = winningMoves(passed);
  return { clean: won.every((m) => m.kind === "piece"), squares: onlySquares(won), moves: won };
}
/** Enemy pieces the player to move can win. */
export function winnable(fen) {
  const won = winningMoves(new Chess(fen));
  return { clean: won.every((m) => m.kind === "piece"), squares: onlySquares(won), moves: won };
}
/** What the opponent wins after a move of the player, once what the move itself took is counted. */
export function leftBehind(fen, uci) {
  const chess = new Chess(fen); const played = chess.move(toMove(uci));
  const taken = played.captured ? PIECE_VALUE[played.captured] : 0;
  const won = winningMoves(new Chess(chess.fen())).filter((m) => m.gain - taken >= THREAT_GAIN);
  return { clean: won.every((m) => m.kind === "piece"), squares: onlySquares(won), moves: won, check: chess.inCheck() };
}
export const factsFor = (family, fen, idea) => (family === "threat" ? threatened(fen) : family === "take" ? winnable(fen) : leftBehind(fen, idea));

/** Why a piece falls: nobody guards it, a cheaper piece attacks it, or there are more attackers than guards. */
export function whyLoose(fen, square) {
  const c = new Chess(fen); const piece = c.get(square);
  const attackers = c.attackers(square, other(piece.color)); const guards = c.attackers(square, piece.color);
  const cheapest = Math.min(...attackers.map((s) => PIECE_VALUE[c.get(s).type]));
  return { reason: !guards.length ? "unguarded" : cheapest < PIECE_VALUE[piece.type] ? "cheaper" : "outnumbered", attackers, guards, piece: piece.type };
}

/** How a move leaves a piece to be taken. */
export function howLeft(fen, uci, square) {
  if (uci.slice(2, 4) === square) return "walked_in";
  const before = new Chess(fen); const color = before.turn();
  return before.attackers(square, color).includes(uci.slice(0, 2)) ? "left_guard" : "opened";
}

/** Pieces worth looking at that are attacked and still safe: what makes "nothing" a real answer. */
export function decoys(fen, color) {
  const c = new Chess(fen);
  return pieces(c, color).filter((p) => p.type !== "k" && p.type !== "p" && c.attackers(p.square, other(color)).length && exchangeGain(c, p.square, other(color)) === 0).map((p) => p.square);
}

/** Captures the player could be tempted by that lose material. */
export function poisoned(fen) {
  const c = new Chess(fen); const side = c.turn(); const out = [];
  for (const m of c.moves({ verbose: true })) {
    if (!m.captured || m.promotion) continue;
    const cost = exchangeGain(new Chess(m.after), m.to, other(side)) - PIECE_VALUE[m.captured];
    if (cost >= THREAT_GAIN) out.push({ uci: uciOf(m), square: m.to });
  }
  return out;
}

const swapCase = (s) => s.replace(/[a-z]/gi, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
/** Same position for the player to move whichever colour they have and whichever side of the board it is on. */
export function materialKey(fen) {
  const [board, turn] = fen.split(" ");
  const rows = turn === "w" ? board.split("/") : swapCase(board).split("/").reverse();
  const mirrored = rows.map((r) => [...r].reverse().join(""));
  return [rows.join("/"), mirrored.join("/")].sort()[0];
}
export const passTurnFen = (fen) => passTurn(fen)?.fen() ?? null;
