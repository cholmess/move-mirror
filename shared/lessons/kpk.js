/**
 * Exact king and pawn against king. Every position is solved once by going backwards from promotion, so "this wins"
 * and "this is a draw" are facts, not engine estimates, and any move that keeps the result counts as right.
 *
 * Inside this file the pawn is always white; positions where Black has the pawn are turned round on the way in.
 * Squares are 0..63 with a1 = 0 and h8 = 63. A table entry is 0 for a draw, or the number of plies until the pawn
 * promotes safely with best play by both sides.
 */
import { Chess } from "chess.js";

const NO_WIN = 0;
const INVALID = 255;
const file = (s) => s & 7;
const rank = (s) => s >> 3;
const gap = (a, b) => Math.max(Math.abs(file(a) - file(b)), Math.abs(rank(a) - rank(b)));
const NAMES = Array.from({ length: 64 }, (_, i) => "abcdefgh"[file(i)] + (rank(i) + 1));
export const squareName = (i) => NAMES[i];
export const squareIndex = (name) => NAMES.indexOf(name);

const KING = Array.from({ length: 64 }, (_, s) => Array.from({ length: 64 }, (_, to) => to).filter((to) => to !== s && gap(s, to) === 1));
const pawnHits = (p, s) => rank(s) === rank(p) + 1 && Math.abs(file(s) - file(p)) === 1;
const at = (turn, wk, bk, p) => (((turn << 6) | wk) << 12) | (bk << 6) | p;

let solved = null;

/** Promotion that wins: the new piece cannot be taken and the lone king is not stalemated (a rook helps there). */
function promotes(wk, bk, p) {
  const to = p + 8;
  if (to === wk || to === bk) return false;
  if (gap(bk, to) === 1 && gap(wk, to) !== 1) return false;
  return true;
}

function solve() {
  const table = new Uint8Array(1 << 19).fill(INVALID);
  const open = [];
  for (let p = 8; p < 56; p++) for (let wk = 0; wk < 64; wk++) for (let bk = 0; bk < 64; bk++) {
    if (wk === p || bk === p || wk === bk || gap(wk, bk) === 1) continue;
    table[at(1, wk, bk, p)] = NO_WIN; open.push(at(1, wk, bk, p));
    if (!pawnHits(p, bk)) { table[at(0, wk, bk, p)] = NO_WIN; open.push(at(0, wk, bk, p)); }
  }
  let left = open;
  for (let ply = 1; ; ply++) {
    const found = []; const rest = [];
    for (const i of left) {
      const p = i & 63; const bk = (i >> 6) & 63; const wk = (i >> 12) & 63;
      const wins = i >> 18 === 0 ? whiteWins(table, wk, bk, p, ply) : blackLoses(table, wk, bk, p);
      (wins ? found : rest).push(i);
    }
    // Ply 1 only holds promotions, which Black positions cannot reach yet; after that an empty ply means the end.
    if (!found.length) break;
    for (const i of found) table[i] = ply;
    left = rest;
  }
  return table;
}

const isWin = (v) => v !== NO_WIN && v !== INVALID;

function whiteWins(table, wk, bk, p, ply) {
  if (rank(p) === 6) { if (promotes(wk, bk, p)) return true; } else if (ply > 1 && p + 8 !== wk && p + 8 !== bk) {
    if (isWin(table[at(1, wk, bk, p + 8)])) return true;
    if (rank(p) === 1 && p + 16 !== wk && p + 16 !== bk && isWin(table[at(1, wk, bk, p + 16)])) return true;
  }
  if (ply === 1) return false;
  return KING[wk].some((to) => to !== p && to !== bk && gap(to, bk) > 1 && isWin(table[at(1, to, bk, p)]));
}

function blackLoses(table, wk, bk, p) {
  let legal = 0;
  for (const to of KING[bk]) {
    if (to === wk || gap(to, wk) === 1 || pawnHits(p, to)) continue;
    if (to === p) return false;
    legal++;
    if (!isWin(table[at(0, wk, to, p)])) return false;
  }
  return legal > 0;
}

const table = () => (solved ??= solve());

/** King, pawn and turn read from a FEN, with the pawn's side as "white"; null when it is another ending. */
export function readKpk(fen) {
  const [board, turn] = String(fen).split(" ");
  const pieces = []; let r = 7; let f = 0;
  for (const c of board) {
    if (c === "/") { r--; f = 0; } else if (/\d/.test(c)) f += Number(c); else { pieces.push({ c, s: r * 8 + f }); f++; }
  }
  const pawns = pieces.filter((x) => x.c.toLowerCase() === "p");
  if (pieces.length !== 3 || pawns.length !== 1) return null;
  const strong = pawns[0].c === "P" ? "w" : "b";
  const turnRound = (s) => (strong === "w" ? s : s ^ 56);
  const king = (color) => turnRound(pieces.find((x) => x.c === (color === "w" ? "K" : "k")).s);
  return { strong, wk: king(strong), bk: king(strong === "w" ? "b" : "w"), p: turnRound(pawns[0].s), turn: turn === strong ? 0 : 1 };
}

/** FEN of a position given with the pawn's side as "white"; `strong` says which colour really has the pawn. */
export function writeKpk({ wk, bk, p, turn }, strong = "w") {
  const real = (s) => (strong === "w" ? s : s ^ 56);
  const cells = Array(64).fill(null);
  cells[real(wk)] = strong === "w" ? "K" : "k"; cells[real(bk)] = strong === "w" ? "k" : "K"; cells[real(p)] = strong === "w" ? "P" : "p";
  const rows = [];
  for (let r = 7; r >= 0; r--) rows.push(Array.from({ length: 8 }, (_, f) => cells[r * 8 + f] ?? "1").join("").replace(/1+/g, (x) => x.length));
  const side = turn === 0 ? strong : strong === "w" ? "b" : "w";
  return `${rows.join("/")} ${side} - - 0 1`;
}

/** Plies until the pawn promotes safely, 0 for a draw, null when the position cannot arise. */
export function pliesToWin({ wk, bk, p, turn }) {
  const v = table()[at(turn, wk, bk, p)];
  return v === INVALID ? null : v;
}

/**
 * Exact value of any position that can come out of king and pawn against king: `result` is what the side that had
 * the pawn gets ("win" | "draw") and `plies` how far the promotion is. `over` marks a finished ending.
 */
export function probe(fen, strong) {
  const kpk = readKpk(fen);
  if (kpk) {
    const chess = new Chess(fen);
    if (chess.isStalemate()) return { result: "draw", plies: null, over: "stalemate" };
    const v = pliesToWin(kpk);
    if (v === null) throw new Error("invalid_position");
    return { result: v ? "win" : "draw", plies: v || null, over: null };
  }
  const chess = new Chess(fen);
  const extra = chess.board().flat().filter((x) => x && x.type !== "k");
  if (!extra.length) return { result: "draw", plies: null, over: "pawn_lost" };
  if (extra.length !== 1 || extra[0].color !== strong) throw new Error("invalid_position");
  if (chess.isStalemate()) return { result: "draw", plies: null, over: "stalemate" };
  if (!["q", "r"].includes(extra[0].type)) return { result: "draw", plies: null, over: "minor_piece" };
  if (chess.turn() !== strong && chess.moves({ verbose: true }).some((m) => m.captured)) return { result: "draw", plies: null, over: "pawn_lost" };
  return { result: "win", plies: 0, over: "promoted" };
}

/** Every legal move with the exact result it leads to. */
export function judgeMoves(fen) {
  const strong = readKpk(fen).strong;
  return new Chess(fen).moves({ verbose: true }).map((m) => ({ uci: m.from + m.to + (m.promotion ?? ""), san: m.san, piece: m.piece, from: m.from, to: m.to, fen: m.after, ...probe(m.after, strong) }));
}

/**
 * Moves of a position in table coordinates, without going through chess.js (thousands of positions are looked at
 * when choosing exercises). `value` is the plies to promotion after the move, 0 when it only draws.
 */
export function tableMoves({ wk, bk, p, turn }) {
  const out = [];
  if (turn === 1) {
    for (const to of KING[bk]) {
      if (to === wk || gap(to, wk) === 1 || pawnHits(p, to)) continue;
      out.push(to === p ? { piece: "k", from: bk, to, takes: true, value: 0, next: null } : { piece: "k", from: bk, to, value: pliesToWin({ wk, bk: to, p, turn: 0 }), next: { wk, bk: to, p, turn: 0 } });
    }
    return out;
  }
  for (const to of KING[wk]) if (to !== p && to !== bk && gap(to, bk) > 1) out.push({ piece: "k", from: wk, to, value: pliesToWin({ wk: to, bk, p, turn: 1 }), next: { wk: to, bk, p, turn: 1 } });
  const push = (to) => out.push({ piece: "p", from: p, to, value: pliesToWin({ wk, bk, p: to, turn: 1 }), next: { wk, bk, p: to, turn: 1 } });
  if (p + 8 !== wk && p + 8 !== bk) {
    if (rank(p) === 6) out.push({ piece: "p", from: p, to: p + 8, promotion: true, value: promotes(wk, bk, p) ? 1 : 0, next: null });
    else { push(p + 8); if (rank(p) === 1 && p + 16 !== wk && p + 16 !== bk) push(p + 16); }
  }
  return out;
}
