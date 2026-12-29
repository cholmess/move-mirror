/**
 * First complete lesson: king and pawn against king, taught through key squares and the opposition.
 * This file holds the ideas as checkable geometry, the positions each kind of exercise draws from, the opponent
 * and the reasons behind feedback. Results come from the exact solver in kpk.js; nothing here is an estimate.
 */
import { Chess } from "chess.js";
import { judgeMoves, pliesToWin, probe, readKpk, squareIndex, squareName, tableMoves, writeKpk } from "./kpk.js";

export const LESSON_RULES = Object.freeze({
  id: "opposition", version: "opposition-lesson-v1",
  // The unaided test opens this many days after practice ends, always with positions the player has not had.
  testAfterDays: 7,
  testPass: 5,
  // A defence counts as held after this many own moves without losing the draw.
  holdMoves: 8,
  maxHint: 4,
});

const file = (s) => s & 7;
const rank = (s) => s >> 3;
const gap = (a, b) => Math.max(Math.abs(file(a) - file(b)), Math.abs(rank(a) - rank(b)));
const isRookPawn = (p) => file(p) === 0 || file(p) === 7;
const other = (color) => (color === "w" ? "b" : "w");

/* ---------- The ideas ---------- */

/**
 * Key squares of a pawn (pawn seen as white): with the king on one of them the pawn queens whoever is to move.
 * Rook pawns only have the two squares beside the corner.
 */
export function keySquareIndexes(p) {
  const f = file(p); const r = rank(p);
  if (isRookPawn(p)) { const near = f === 0 ? 1 : 6; return [48 + near, 56 + near]; }
  const ranks = r <= 3 ? [r + 2] : r === 4 ? [r + 1, r + 2] : [r + 1];
  return ranks.flatMap((rr) => [f - 1, f, f + 1].map((ff) => rr * 8 + ff));
}

export function keySquares(fen) {
  const k = readKpk(fen);
  if (!k) return [];
  return keySquareIndexes(k.p).map((s) => squareName(k.strong === "w" ? s : s ^ 56));
}

/** The opposition: kings on the same file or rank with exactly one square between them. */
export function facing(wk, bk) {
  const df = Math.abs(file(wk) - file(bk)); const dr = Math.abs(rank(wk) - rank(bk));
  return (df === 0 && dr === 2) || (dr === 0 && df === 2);
}

/** What a move does, in the lesson's terms. */
function idea(k, move) {
  if (move.promotion) return "promote";
  if (move.takes) return "take_pawn";
  if (move.piece === "p") return "pawn";
  const { wk, bk } = move.next;
  if (facing(wk, bk) && file(wk) === file(bk)) return "opposition";
  if (k.turn === 0 && keySquareIndexes(k.p).includes(move.to)) return "key_square";
  if (facing(wk, bk)) return "opposition";
  if (k.turn === 0) return "approach";
  if (isRookPawn(k.p)) return "corner";
  return file(move.to) === file(k.p) && rank(move.to) > rank(k.p) ? "stay_in_front" : "approach";
}

const tableMoveOf = (fen, uci) => {
  const k = readKpk(fen); const real = (name) => (k.strong === "w" ? squareIndex(name) : squareIndex(name) ^ 56);
  return tableMoves(k).find((m) => m.from === real(uci.slice(0, 2)) && m.to === real(uci.slice(2, 4)));
};
export const moveIdea = (fen, uci) => idea(readKpk(fen), tableMoveOf(fen, uci));

/** Why a position is a win or a draw, as a reason the board can back up. */
export function resultReason(fen) {
  const k = readKpk(fen); const win = pliesToWin(k) > 0;
  const good = tableMoves(k).filter((m) => (m.value > 0) === win);
  const ideas = good.map((m) => idea(k, m));
  if (!win && isRookPawn(k.p)) return "rook_corner";
  if (win && keySquareIndexes(k.p).includes(k.wk)) return "king_on_key";
  if (facing(k.wk, k.bk) && file(k.wk) === file(k.bk)) {
    if (win && k.turn === 1) return "has_opposition";
    if (!win && k.turn === 0) return "faces_opposition";
  }
  if (good.length && ideas.every((i) => i === "opposition")) return win ? "takes_opposition" : "defender_takes_opposition";
  if (!win && good.length && ideas.every((i) => i === "stay_in_front")) return "straight_back";
  return win ? "reaches_key" : "covers_key";
}

/* ---------- The opponent ---------- */

/**
 * The hardest move to answer: the one after which the smallest share of replies keeps what the other side has. The
 * side with the pawn does not give it away, and nobody goes back to a position already on the board if it can be
 * avoided. In a lost position, equally hard moves are told apart by how long they last.
 */
function hardest(moves, wins, seen) {
  const scored = moves.filter((m) => m.next).map((m) => {
    const replies = tableMoves(m.next); const right = replies.filter((r) => (r.value > 0) === wins);
    const cost = (replies.some((r) => r.takes) ? 10 : 0) + (seen.has(positionId(m.next)) ? 5 : 0) + (replies.length ? right.length / replies.length : 2) - (wins ? m.value / 1000 : 0);
    return { m, cost };
  });
  return scored.length ? scored.reduce((a, b) => (b.cost < a.cost ? b : a)).m : moves[0];
}

const positionId = (k) => `${k.wk}-${k.bk}-${k.p}-${k.turn}`;
/** Same position for the learner whichever side of the board it is on and whoever has the pawn. */
export function lessonKey(fen) {
  const k = readKpk(fen);
  if (!k) return null;
  const m = file(k.p) > 3 ? { wk: k.wk ^ 7, bk: k.bk ^ 7, p: k.p ^ 7, turn: k.turn } : k;
  return positionId(m);
}

function reply(k, seen = new Set()) {
  const moves = tableMoves(k);
  if (!moves.length) return null;
  if (k.turn === 0) { const wins = moves.filter((m) => m.value > 0); return wins.length ? wins.reduce((a, b) => (b.value < a.value ? b : a)) : hardest(moves, false, seen); }
  const draws = moves.filter((m) => m.value === 0);
  if (draws.length) return draws.find((m) => m.takes) ?? draws.find((m) => idea(k, m) === "opposition") ?? draws[0];
  return hardest(moves, true, seen);
}

/** The opponent's move in UCI; `history` are the FENs already on the board, so a drawn attack does not go in circles. */
export function opponentMove(fen, history = []) {
  const k = readKpk(fen);
  const seen = new Set(history.map(readKpk).filter(Boolean).map(positionId));
  const m = reply(k, seen);
  if (!m) return null;
  const real = (s) => squareName(k.strong === "w" ? s : s ^ 56);
  return `${real(m.from)}${real(m.to)}${m.promotion ? promotionPiece(k, m) : ""}`;
}
// A queen, unless it would stalemate the lone king.
function promotionPiece(k, m) {
  const fen = writeKpk(k); const c = new Chess(fen);
  c.move({ from: squareName(m.from), to: squareName(m.to), promotion: "q" });
  return c.isStalemate() ? "r" : "q";
}

/* ---------- Exercises ---------- */

/** What the player has to do in each family of positions. */
export const FAMILIES = Object.freeze({ attack: "win", hold: "draw", rook: "draw" });

const onlyGood = (k, win) => { const all = tableMoves(k); const good = all.filter((m) => (m.value > 0) === win); return all.length > 2 && good.length === 1 ? good[0] : null; };

/** Moments along best play where a single move keeps the result: how much the position really asks. */
function onlyMoments(start, win, limit = 8) {
  let k = start; let n = 0; const seen = new Set();
  for (let i = 0; i < limit; i++) {
    seen.add(positionId(k));
    if (onlyGood(k, win)) n++;
    const good = tableMoves(k).filter((m) => (m.value > 0) === win && m.next);
    if (!good.length) break;
    const mine = win ? good.reduce((a, b) => (b.value < a.value ? b : a)) : good[0];
    const theirs = reply(mine.next, seen);
    if (!theirs?.next) break;
    k = theirs.next;
  }
  return n;
}

/** Family of a position where the player is to move, or null when it does not ask for the lesson's ideas. */
function familyOf(k) {
  const v = pliesToWin(k); const r = rank(k.p);
  if (v === null || gap(k.wk, k.p) > 2 || gap(k.wk, k.bk) > 4 || gap(k.bk, k.p) > 4) return null;
  // Nothing to learn from a pawn that can simply be taken.
  if (k.turn === 1 && gap(k.bk, k.p) === 1) return null;
  // A king already behind the pawn makes it a race, which is another lesson.
  if (!isRookPawn(k.p) && rank(k.bk) <= r) return null;
  if (k.turn === 0) {
    if (isRookPawn(k.p) || r > 4 || v < 11) return null;
    const m = onlyGood(k, true);
    return m && ["opposition", "key_square"].includes(idea(k, m)) && onlyMoments(k, true) >= 2 ? "attack" : null;
  }
  if (v !== 0) return null;
  const m = onlyGood(k, false);
  if (!m || onlyMoments(k, false) < 2) return null;
  if (isRookPawn(k.p)) return r >= 2 && r <= 5 && rank(k.wk) >= r ? "rook" : null;
  return rank(k.wk) >= r - 1 && ["opposition", "stay_in_front"].includes(idea(k, m)) ? "hold" : null;
}

let pools = null;
/**
 * Start positions of each family, pawn on files a-d. `first` positions begin with the player's move; `after` ones
 * begin a move earlier, with the opponent to play, so whose turn it is never gives the answer away.
 */
export function familyPools() {
  if (pools) return pools;
  const out = Object.fromEntries(Object.keys(FAMILIES).map((f) => [f, { first: [], after: [] }]));
  const byId = new Map(); const all = [];
  for (let p = 8; p < 48; p++) {
    if (file(p) > 3) continue;
    for (let wk = 0; wk < 64; wk++) for (let bk = 0; bk < 64; bk++) for (const turn of [0, 1]) {
      const k = { wk, bk, p, turn }; const f = familyOf(k);
      if (f) { out[f].first.push(k); byId.set(positionId(k), f); } else if (pliesToWin(k) !== null) all.push(k);
    }
  }
  for (const k of all) {
    if ((!isRookPawn(k.p) && rank(k.bk) <= rank(k.p)) || gap(k.wk, k.p) > 2 || gap(k.wk, k.bk) > 4 || (k.turn === 1 && gap(k.bk, k.p) === 1)) continue;
    const m = reply(k); const f = m?.next ? byId.get(positionId(m.next)) : null;
    if (f && (pliesToWin(k) > 0) === (FAMILIES[f] === "win")) out[f].after.push(k);
  }
  return (pools = out);
}

/** Small seeded generator, so a stored seed always gives the same choice. */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

/**
 * A new start position of a family: never one in `used` (lessonKey), preferring a pawn square not in `pawns`.
 * `turn` "first" | "after" | "any"; `colors` lets Black have the pawn too.
 */
export function pickPosition(family, { used = new Set(), pawns = new Set(), random, turn = "any", colors = false }) {
  const { first, after } = familyPools()[family];
  const wanted = turn === "first" ? first : turn === "after" ? after : random() < 0.5 && after.length ? after : first;
  const fresh = (list) => list.filter((k) => !used.has(positionId(k)) && !(reply(k)?.next && list === after && used.has(positionId(reply(k).next))));
  const free = fresh(wanted).length ? fresh(wanted) : fresh(wanted === first ? after : first);
  // With every position used, a repeat is better than no exercise.
  const list = free.length ? free : wanted;
  const spread = list.filter((k) => !pawns.has(k.p));
  const from = spread.length ? spread : list;
  // Pawn square first, then position: otherwise the squares with most positions would fill every session.
  const squares = [...new Set(from.map((k) => k.p))];
  const p = squares[Math.floor(random() * squares.length)];
  const same = from.filter((k) => k.p === p); const k = same[Math.floor(random() * same.length)];
  const mirrored = random() < 0.5 ? { wk: k.wk ^ 7, bk: k.bk ^ 7, p: k.p ^ 7, turn: k.turn } : k;
  return { fen: writeKpk(mirrored, colors && random() < 0.5 ? "b" : "w"), pawn: k.p };
}

/* ---------- Playing it out ---------- */

const uciMove = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const sanOf = (fen, uci) => new Chess(fen).move(uciMove(uci)).san;

/** Why the player's move threw the result away: the opponent's answer to it and the moves that kept it. */
export function explainMistake(fen, uci) {
  const k = readKpk(fen); const strong = k.turn === 0; const target = strong ? "win" : "draw";
  const moves = judgeMoves(fen); const played = moves.find((m) => m.uci === uci);
  const right = moves.filter((m) => m.result === target && (!m.uci[4] || m.uci[4] === "q" || m.uci[4] === "r"))
    .sort((a, b) => (a.plies ?? 0) - (b.plies ?? 0))[0] ?? null;
  const base = { san: played.san, uci, right: right && { uci: right.uci, san: right.san, idea: moveIdea(fen, right.uci) } };
  if (played.over === "stalemate" || played.over === "minor_piece") return { ...base, reason: played.over, reply: null };
  if (played.over === "pawn_lost") {
    const take = new Chess(played.fen).moves({ verbose: true }).find((m) => m.captured);
    return { ...base, reason: "pawn_lost", reply: take ? { uci: take.from + take.to, san: take.san } : null };
  }
  const answer = opponentMove(played.fen); const next = readKpk(played.fen); const m = tableMoveOf(played.fen, answer); const what = idea(next, m);
  const answered = { uci: answer, san: sanOf(played.fen, answer) };
  let reason;
  if (strong) reason = what === "take_pawn" ? "pawn_lost" : played.piece === "p" ? (what === "opposition" ? "push_gave_opposition" : "push_early") : what === "opposition" ? "gave_opposition" : "key_covered";
  else reason = ["pawn", "promote"].includes(what) ? "pawn_runs" : isRookPawn(k.p) ? "left_corner" : what === "opposition" ? "defender_lost_opposition" : what === "key_square" ? "key_reached" : "left_front";
  return { ...base, reason, reply: answered };
}

/** Idea the next hint should name, from the moves that keep the result. */
export function hintIdea(fen) {
  const k = readKpk(fen); const win = pliesToWin(k) > 0;
  const good = tableMoves(k).filter((m) => (m.value > 0) === win).sort((a, b) => (win ? a.value - b.value : 0));
  const ideas = good.map((m) => idea(k, m));
  const best = good[0];
  const pick = ideas.includes("take_pawn") ? "take_pawn" : ideas.includes("promote") ? "promote" : win ? idea(k, best) : ideas.includes("opposition") ? "opposition" : ideas.includes("corner") ? "corner" : ideas.includes("stay_in_front") ? "stay_in_front" : ideas[0];
  const m = good[ideas.indexOf(pick)];
  const real = (s) => squareName(k.strong === "w" ? s : s ^ 56);
  return { idea: pick, uci: `${real(m.from)}${real(m.to)}` };
}

/**
 * Applies the player's move and the opponent's answer. Returns either a mistake (nothing is played) or the new
 * position, with `done` when the ending is over in the player's favour.
 */
export function playMove({ fen, uci, history, target }) {
  const strong = readKpk(fen).strong;
  let moved;
  try { const c = new Chess(fen); c.move(uciMove(uci)); moved = c.fen(); } catch { throw new Error("invalid_move"); }
  const after = probe(moved, strong);
  if (after.result !== target) return { mistake: explainMistake(fen, uci) };
  if (after.over) return { fen: moved, replyUci: null, done: after.over };
  const answer = opponentMove(moved, history);
  const c = new Chess(moved); c.move(uciMove(answer));
  const next = c.fen(); const state = probe(next, strong);
  if (state.over) return { fen: next, replyUci: answer, done: state.over };
  const key = positionId(readKpk(next));
  const times = history.map(readKpk).filter(Boolean).filter((x) => positionId(x) === key).length + 1;
  if (times >= 3) return target === "draw" ? { fen: next, replyUci: answer, done: "repetition" } : { mistake: { ...explainRepeat(fen, uci) } };
  return { fen: next, replyUci: answer, done: null };
}
function explainRepeat(fen, uci) {
  const h = hintIdea(fen);
  return { san: sanOf(fen, uci), uci, reason: "repetition", reply: null, right: { uci: h.uci, san: sanOf(fen, h.uci + (h.idea === "promote" ? "q" : "")), idea: h.idea } };
}
