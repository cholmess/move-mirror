/**
 * What the opponent's move really threatens, from board facts (chess.js), not from whether it captured something.
 * A threat is what the opponent would do next if the player passed: mate in one, or a capture or promotion that wins
 * material once the exchanges on that square are played out. Version: sparring-threats-v1.
 */
import { Chess } from "chess.js";

export const PIECE_VALUE = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
/** Smallest material gain that counts as a threat: the exchange. A loose pawn alone does not. */
export const THREAT_GAIN = 2;

const other = (c) => (c === "w" ? "b" : "w");
const uciOf = (m) => `${m.from}${m.to}${m.promotion ?? ""}`;

/** Material the side to capture nets on `square`, both sides taking with their cheapest piece and free to stop. */
export function exchangeGain(chess, square, side) {
  const board = new Chess(chess.fen());
  const target = board.get(square);
  if (!target) return 0;
  function take(value, color) {
    const attackers = board.attackers(square, color).map((s) => ({ s, ...board.get(s) })).sort((a, b) => PIECE_VALUE[a.type] - PIECE_VALUE[b.type]);
    const first = attackers[0];
    if (!first) return 0;
    if (first.type === "k" && board.attackers(square, other(color)).length) return 0;
    board.remove(first.s);
    return Math.max(0, value - take(PIECE_VALUE[first.type], other(color)));
  }
  return take(PIECE_VALUE[target.type], side);
}

/** The same position with the other side to move; null when that is not a legal position (a side in check cannot pass). */
export function passTurn(fen) {
  if (new Chess(fen).inCheck()) return null;
  const parts = fen.split(" ");
  parts[1] = other(parts[1]); parts[3] = "-";
  try { return new Chess(parts.join(" ")); } catch { return null; }
}

/** Mates in one and winning captures or promotions of the side to move, one per target square, biggest gain first. */
export function winningMoves(chess, { mates = true } = {}) {
  const side = chess.turn();
  const bySquare = new Map(); let mate = null;
  for (const m of chess.moves({ verbose: true })) {
    if (mates && !mate && m.san.endsWith("#")) mate = { kind: "mate", uci: uciOf(m), san: m.san, from: m.from, gain: 100 };
    if (!m.captured && !m.promotion) continue;
    const won = (m.captured ? PIECE_VALUE[m.captured] : 0) + (m.promotion ? PIECE_VALUE[m.promotion] - 1 : 0);
    if (won < THREAT_GAIN) continue;
    const gain = won - exchangeGain(new Chess(m.after), m.to, other(side));
    if (gain < THREAT_GAIN || gain <= (bySquare.get(m.to)?.gain ?? 0)) continue;
    bySquare.set(m.to, { kind: m.captured ? "piece" : "promotion", uci: uciOf(m), san: m.san, from: m.from, square: m.to, piece: m.captured ?? "p", gain });
  }
  return [...(mate ? [mate] : []), ...[...bySquare.values()].sort((a, b) => b.gain - a.gain || a.square.localeCompare(b.square))];
}

/** Threats standing after the opponent's move; `fresh` marks those the move created. Empty when it gives check. */
export function threatsAfter(fenBefore, fenAfter) {
  const passed = passTurn(fenAfter);
  if (!passed) return [];
  const found = winningMoves(passed);
  if (!found.length) return [];
  const already = new Set(winningMoves(new Chess(fenBefore), { mates: false }).map((t) => `${t.square}${t.piece}`));
  return found.map((t) => ({ ...t, fresh: t.kind === "mate" || !already.has(`${t.square}${t.piece}`) }));
}

/**
 * Replies that neither allow mate in one nor lose material net of what they win. Only worth counting when the player
 * has something to answer.
 */
export function countSafeReplies(fenAfter) {
  const chess = new Chess(fenAfter);
  let safe = 0;
  for (const r of chess.moves({ verbose: true })) {
    const next = new Chess(r.after);
    if (next.isCheckmate()) { safe += 1; continue; }
    const answers = winningMoves(next);
    const lost = answers[0]?.gain ?? 0;
    const won = (r.captured ? PIECE_VALUE[r.captured] : 0) + (r.promotion ? PIECE_VALUE[r.promotion] - 1 : 0);
    if (lost < 100 && won - lost > -THREAT_GAIN) safe += 1;
  }
  return safe;
}

/** The defensive idea behind the best reply, in the Defense Lab's vocabulary; null when nothing had to be answered. */
export function defensiveResource(fenAfter, replyUci, threats, checkFrom = null) {
  const chess = new Chess(fenAfter);
  const inCheck = chess.inCheck();
  if (!inCheck && !threats.length) return null;
  let reply = null;
  try { reply = replyUci ? chess.move({ from: replyUci.slice(0, 2), to: replyUci.slice(2, 4), promotion: replyUci[4] }) : null; } catch { reply = null; }
  if (!reply) return "unknown";
  const main = threats[0];
  const attackers = inCheck ? [checkFrom] : threats.map((t) => t.from);
  if (reply.captured && attackers.includes(reply.to)) return "capture_attacker";
  if (chess.inCheck()) return inCheck ? "countercheck" : "counterattack";
  if (reply.piece === "k") return "create_escape_square";
  if (inCheck) return "block_or_interpose";
  if (threats.some((t) => t.square === reply.from)) return "move_attacked_piece";
  const left = passTurn(chess.fen()) ? winningMoves(new Chess(chess.fen())) : [];
  const stands = left.some((t) => t.kind === main.kind && (t.kind === "mate" || t.square === main.square));
  if (stands) return "counterattack";
  if (main.kind === "mate") return reply.captured ? "remove_defender" : "block_or_interpose";
  return chess.attackers(main.square, other(reply.color)).includes(main.from) ? "defend_target" : "block_or_interpose";
}
