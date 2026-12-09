/**
 * Verifiable facts for the coach, and the check that Claude's claims rest on them.
 *
 * Claude used to receive engine lines and word them; only the moves and squares it named were checked. The "why"
 * was not: "this wins a pawn" or "your king is exposed" could be invented. Now:
 *  1. Before asking Claude, the app computes numbered facts by replaying the engine lines with chess.js: the
 *     opponent's threats before the move, what the reply refuting the played move does, the material each line
 *     wins or loses, what the move leaves undefended, and what happens to the king.
 *  2. Claude answers as a list of claims, each citing the facts it rests on.
 *  3. verifyClaims rejects an answer when a claim cites no fact or a fact that does not exist, or when it asserts
 *     material, king danger, mate or a threat that none of its cited facts supports.
 * Version: coach-claims-v2 (v2: a "line" fact with the engine lines in SAN, and the concrete-reason check).
 */
import { Chess } from "chess.js";

export const CLAIMS_VERSION = "coach-claims-v2";

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const MAX_LINE = 8;

function play(chess, uci) {
  if (typeof uci !== "string" || uci.length < 4) return null;
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}
function material(chess, color) {
  let m = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.color === color) m += VALUE[p.type];
  return m;
}
/** Material of `color` minus the opponent's. */
function balance(chess, color) { return material(chess, color) - material(chess, color === "w" ? "b" : "w"); }

/** Pawns of `color` on the king's file and the two next to it, one or two ranks in front, when the king is on a wing. */
function shelter(chess, color) {
  const king = chess.board().flat().find((p) => p?.type === "k" && p.color === color);
  if (!king) return null;
  const file = king.square.charCodeAt(0) - 97; const rank = Number(king.square[1]);
  const home = color === "w" ? 1 : 8;
  if (Math.abs(rank - home) > 1 || (file > 2 && file < 5)) return null;
  const dir = color === "w" ? 1 : -1; let count = 0;
  for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1); f++) for (let d = 1; d <= 2; d++) {
    const p = chess.get(String.fromCharCode(97 + f) + (rank + d * dir));
    if (p?.type === "p" && p.color === color) { count++; break; }
  }
  return count;
}

/** Pieces of `color` (not the king) that the opponent attacks and that are undefended or attacked by a cheaper piece; pawns only when undefended. */
function loosePieces(chess, color) {
  const enemy = color === "w" ? "b" : "w"; const out = [];
  for (const row of chess.board()) for (const p of row) {
    if (!p || p.color !== color || p.type === "k") continue;
    const attackers = chess.attackers(p.square, enemy);
    if (!attackers.length) continue;
    const cheapest = Math.min(...attackers.map((sq) => VALUE[chess.get(sq)?.type] ?? 9));
    const defended = chess.attackers(p.square, color).length > 0;
    if (p.type === "p" ? !defended : (!defended || cheapest < VALUE[p.type])) out.push({ piece: NAME[p.type], square: p.square, defended });
  }
  return out;
}

/**
 * Replays a line and reports what it does for `color` (the player): material change, captures by each side,
 * checks against the player's king, mate, and the king's pawn shelter before and after.
 */
function replay(fen, ucis, color) {
  const chess = new Chess(fen); const start = balance(chess, color); const shelterBefore = shelter(chess, color);
  const san = []; const won = []; const lost = []; let checksAgainst = 0; let last = null;
  for (const uci of (ucis ?? []).slice(0, MAX_LINE)) {
    const mover = chess.turn(); const move = play(chess, uci);
    if (!move) break;
    san.push(move.san); last = move;
    if (move.captured) (mover === color ? won : lost).push(NAME[move.captured]);
    if (move.san.includes("+") || move.san.includes("#")) { if (mover !== color) checksAgainst++; }
  }
  // A line that stops right after a capture the other side can take back has not settled the material.
  const settled = !(last?.captured && !chess.isCheckmate() && chess.attackers(last.to, chess.turn()).length > 0);
  return { san, delta: balance(chess, color) - start, settled, won, lost, checksAgainst, mate: chess.isCheckmate(),
    matedPlayer: chess.isCheckmate() && chess.turn() === color, shelterBefore, shelterAfter: shelter(chess, color), chess };
}

const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

/**
 * Numbered facts about one decision.
 * @param {object} input
 * @param {string} input.fen position before the player's move (the player is the side to move)
 * @param {string|null} [input.playedUci] the move the player played or considered
 * @param {string[]} [input.replyUci] the engine's reply line after the played move (refutation)
 * @param {string[]} [input.bestUci] the engine's best line from the position
 * @returns {Array<{ id: string, kind: string, text: string, data: object }>}
 */
export function buildClaimFacts({ fen, playedUci = null, replyUci = [], bestUci = [], attacks = false }) {
  let start; try { start = new Chess(fen); } catch { return []; }
  const color = start.turn(); const enemy = color === "w" ? "b" : "w";
  const facts = []; const add = (kind, text, data) => facts.push({ id: `F${facts.length + 1}`, kind, text, data });

  // Threats the opponent already had before the move.
  for (const p of loosePieces(start, color)) {
    add("threat", `Before the move, the opponent attacked the ${p.piece} on ${p.square}${p.defended ? ", which a cheaper piece attacks" : ", which was undefended"}.`,
      { phase: "before", pieces: [p.piece], square: p.square });
  }

  if (playedUci) {
    const afterPlayed = new Chess(fen); const played = play(afterPlayed, playedUci);
    if (played) {
      if (played.captured) add("material", `The played move ${played.san} captures a ${NAME[played.captured]}.`, { line: "played-move", delta: VALUE[played.captured], pieces: [NAME[played.captured]] });
      for (const p of loosePieces(afterPlayed, color)) {
        add("hanging", `After ${played.san}, the ${p.piece} on ${p.square} is attacked and ${p.defended ? "only defended against a cheaper attacker" : "undefended"}.`,
          { line: "played", pieces: [p.piece], square: p.square });
      }
      const line = replay(fen, [playedUci, ...(replyUci ?? [])], color);
      if (replyUci?.length) {
        const reply = new Chess(afterPlayed.fen()); const r = play(reply, replyUci[0]);
        if (r) {
          const parts = [];
          if (r.captured) parts.push(`captures the ${NAME[r.captured]} on ${r.to}`);
          if (r.san.includes("#")) parts.push("gives mate");
          else if (r.san.includes("+")) parts.push("gives check");
          const recapturable = Boolean(r.captured) && !reply.isCheckmate() && reply.attackers(r.to, color).length > 0;
          const attacked = loosePieces(reply, color).filter((p) => reply.attackers(p.square, enemy).includes(r.to));
          if (attacked.length) parts.push(`then attacks ${attacked.map((a) => `the ${a.piece} on ${a.square}`).join(" and ")}`);
          add("refutation", `The engine's reply ${r.san} ${parts.length ? parts.join(", ") : "is the strongest answer"}${recapturable ? ` (the player can take back on ${r.to})` : ""}.`,
            { line: "played", pieces: [...(r.captured ? [NAME[r.captured]] : []), ...attacked.map((a) => a.piece)], capture: Boolean(r.captured), recapturable, check: r.san.includes("+"), mate: r.san.includes("#"), threat: attacked.length > 0 });
        }
        if (line.settled) add("material", line.delta === 0
          ? `After ${line.san.join(" ")}, material stays level.`
          : `After ${line.san.join(" ")}, the player is ${line.delta < 0 ? "down" : "up"} ${Math.abs(line.delta)} pawn${Math.abs(line.delta) === 1 ? "" : "s"} of material (${sign(line.delta)}).`,
          { line: "played", delta: line.delta, pieces: [...line.won, ...line.lost], won: line.won, lost: line.lost });
        if (line.mate) add("mate", `The line ${line.san.join(" ")} ends in mate ${line.matedPlayer ? "against the player" : "for the player"}.`, { line: "played", against: line.matedPlayer });
      }
      const weakened = line.shelterBefore !== null && line.shelterAfter !== null && line.shelterAfter < line.shelterBefore;
      if (weakened || line.checksAgainst > 0 || line.matedPlayer) {
        add("king", `In the line after ${played.san}, the player's king ${[
          weakened ? `loses pawn cover (${line.shelterBefore} → ${line.shelterAfter} pawns in front)` : null,
          line.checksAgainst ? `receives ${line.checksAgainst} check${line.checksAgainst === 1 ? "" : "s"}` : null,
          line.matedPlayer ? "is mated" : null].filter(Boolean).join(" and ")}.`,
          { line: "played", weakened, checksAgainst: line.checksAgainst, mated: line.matedPlayer });
      }
    }
  }

  if (bestUci?.length) {
    const best = replay(fen, bestUci, color);
    if (best.san.length) {
      if (best.settled) add("material", best.delta === 0
        ? `In the engine's line ${best.san.join(" ")}, material stays level.`
        : `In the engine's line ${best.san.join(" ")}, the player ${best.delta > 0 ? "wins" : "gives up"} ${Math.abs(best.delta)} pawn${Math.abs(best.delta) === 1 ? "" : "s"} of material (${sign(best.delta)}).`,
        { line: "best", delta: best.delta, pieces: [...best.won, ...best.lost], won: best.won, lost: best.lost });
      if (best.mate) add("mate", `The engine's line ${best.san.join(" ")} ends in mate ${best.matedPlayer ? "against the player" : "for the player"}.`, { line: "best", against: best.matedPlayer });
      // The engine's line attacks the opponent's king or pieces.
      const opp = loosePieces(best.chess, enemy);
      if (opp.length) add("threat", `After the engine's line, the opponent's ${opp.map((p) => `${p.piece} on ${p.square}`).join(" and ")} ${opp.length === 1 ? "is" : "are"} attacked and not safely defended.`,
        { phase: "best", pieces: opp.map((p) => p.piece), square: opp[0].square });
    }
  }
  const lines = lineFact({ fen, playedUci, replyUci, bestUci });
  if (lines) add(lines.kind, lines.text, lines.data);
  // What each first move attacks at once (after the line fact, so the numbering above stays the same).
  if (attacks) {
    for (const [which, uci] of [["best", bestUci?.[0]], ["played", playedUci]]) {
      const a = moveAttacks(fen, uci);
      if (!a?.targets.length) continue;
      const list = a.targets.map((t) => `the ${t.piece} on ${t.square} (with the ${t.by.piece} on ${t.by.square})`).join(" and ");
      const who = which === "best" ? `The engine's move ${a.san}` : `The played move ${a.san}`;
      add("threat", `${who} attacks ${list}${a.targets.length >= 2 ? ": two pieces at once" : ""}.`,
        { phase: `${which}-move`, line: which, san: a.san, pieces: a.targets.map((t) => t.piece), square: a.targets[0].square, targets: a.targets, double: a.targets.length >= 2 });
    }
  }
  return facts;
}

/**
 * Enemy pieces (not pawns) that a move attacks and that were not attacked before it, with one attacker each:
 * the moved piece itself, or a piece whose line the move opened (a discovered attack). A check counts as the king.
 * @returns {{ san: string, targets: Array<{ piece: string, square: string, defended: boolean, by: { piece: string, square: string } }> } | null}
 */
export function moveAttacks(fen, uci) {
  let chess; try { chess = new Chess(fen); } catch { return null; }
  const color = chess.turn(); const enemy = color === "w" ? "b" : "w";
  const before = new Map();
  for (const row of chess.board()) for (const p of row) if (p && p.color === enemy && p.type !== "p") before.set(p.square, chess.attackers(p.square, color).length > 0);
  const move = play(chess, uci); if (!move) return null;
  const targets = [];
  for (const row of chess.board()) for (const p of row) {
    if (!p || p.color !== enemy || p.type === "p") continue;
    const attackers = chess.attackers(p.square, color);
    if (!attackers.length || before.get(p.square)) continue;
    // Prefer the moved piece as the attacker; otherwise the piece whose line it opened.
    const from = attackers.includes(move.to) ? move.to : attackers[0];
    const by = chess.get(from);
    targets.push({ piece: NAME[p.type], square: p.square, defended: chess.attackers(p.square, enemy).length > 0, by: { piece: NAME[by.type], square: from } });
  }
  targets.sort((a, b) => VALUE[Object.keys(NAME).find((k) => NAME[k] === b.piece)] - VALUE[Object.keys(NAME).find((k) => NAME[k] === a.piece)]);
  return { san: move.san, targets };
}

/**
 * The engine lines themselves as a fact, in SAN, so every explanation starts from the concrete line Stockfish gave.
 * Added last so the numbering of the other facts does not change. Not a concrete reason on its own.
 */
export function lineFact({ fen, playedUci = null, replyUci = [], bestUci = [] }) {
  const sanOf = (ucis) => { let c; try { c = new Chess(fen); } catch { return []; } const out = [];
    for (const u of (ucis ?? []).slice(0, MAX_LINE)) { const m = play(c, u); if (!m) break; out.push(m.san); } return out; };
  const best = sanOf(bestUci); const played = playedUci ? sanOf([playedUci, ...(replyUci ?? [])]) : [];
  if (!best.length && !played.length) return null;
  const parts = [];
  if (best.length) parts.push(`the engine's best line is ${best.join(" ")}`);
  if (played.length > 1) parts.push(`after the played move the engine continues ${played.join(" ")}`);
  else if (played.length) parts.push(`the played move was ${played[0]}`);
  return { kind: "line", text: `${parts.join("; ")}.`.replace(/^t/, "T"), data: { best, played } };
}

/** A fact that says concretely why a move is better or worse: material, a threat, check or mate, a loose piece, the king. */
export function isConcreteFact(fact) {
  const d = fact?.data ?? {};
  if (fact?.kind === "material") return Number(d.delta) !== 0;
  if (fact?.kind === "refutation") return Boolean((d.capture && !d.recapturable) || d.check || d.mate || d.threat);
  return ["hanging", "king", "mate", "threat"].includes(fact?.kind);
}

/** Whether some claim cites a concrete fact. */
export function citesConcreteReason(claims, facts) {
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  return (claims ?? []).some((c) => (c?.fact_ids ?? []).some((id) => isConcreteFact(byId.get(id))));
}

/** Said, word for word, when the engine line shows no concrete reason. */
export const NO_CONCRETE_REASON = Object.freeze({
  es: "En la línea del motor no encontré un motivo concreto (material, una amenaza, un jaque o el rey expuesto) que explique la diferencia; parece una cuestión de posición más que de táctica.",
  en: "I found no concrete reason in the engine's line (material, a threat, a check or an exposed king) that explains the difference; it looks positional rather than tactical.",
  de: "In der Engine-Variante habe ich keinen konkreten Grund gefunden (Material, eine Drohung, ein Schach oder ein ungeschützter König), der den Unterschied erklärt; es wirkt eher positionell als taktisch.",
});

// ---------- claim checking ----------

const PIECE_WORDS = {
  pawn: ["peón", "peon", "peones", "pawn", "pawns", "bauer", "bauern"],
  knight: ["caballo", "knight", "springer"],
  bishop: ["alfil", "bishop", "läufer", "laufer"],
  rook: ["torre", "rook", "turm"],
  queen: ["dama", "reina", "queen", "dame"],
};
// Assertions that need a fact behind them. Each pattern is checked in every language, so a reply in the wrong
// language is still checked.
const MATERIAL = [
  /\b(gan(a|as|an|ar|ando|aba|aría|aste|ó)|pierde(s|n)?|perd(er|iendo|ía|iste|ió)|cae|regala(s)?|entrega(s)?)\b[^.;:]{0,30}\b(peón|peon|peones|pieza|piezas|calidad|alfil|caballo|torre|dama|reina|material)\b/i,
  /\b(peón|pieza|calidad) de (más|menos)\b/i,
  /\b(wins?|winning|won|loses?|losing|lost|drops?|dropping|hangs?|hanging|gives? up|giving up)\b[^.;:]{0,30}\b(pawns?|pieces?|exchange|bishop|knight|rook|queen|material)\b/i,
  /\b(pawn|piece|exchange) (up|down)\b/i,
  /\b(gewinn(t|st|en)|verlier(t|st|en)|verloren|hängt|einbüßen)\b[^.;:]{0,30}\b(bauern?|figur(en)?|qualität|läufer|springer|turm|dame|material)\b/i,
];
const KING = [
  /\brey\b[^.;:]{0,30}\b(expuest|desprotegid|insegur|débil|debil|abiert|vulnerable|desnud)/i,
  /\bking\b[^.;:]{0,30}\b(expos|unsafe|vulnerable|weak|open|bare|naked|unprotected)/i,
  /\bkönig\b[^.;:]{0,30}\b(ungeschützt|offen|unsicher|schwach|exponiert|entblößt|nackt)/i,
];
const MATE = [/\b(jaque ?mate|mate)\b/i, /\b(checkmate|mates?|mating)\b/i, /\bmatt\b/i];
const THREAT = [
  /\bamenaza(ba|s|n)?\b[^.;:]{0,15}\b(con |de )?(capturar|comer|tomar|ganar|dar jaque|atrapar)\b/i,
  /\bthreat(en|ens|ened|ening)?s?\b[^.;:]{0,15}\b(to )?(take|capture|win|trap|check|fork)\b/i,
  /\bdroh(t|te|en|st)\b[^.;:]{0,20}\b(schlagen|gewinnen|fangen|schach|gabel)/i,
];

const any = (patterns, text) => patterns.some((p) => p.test(text));
function piecesNamed(text) {
  const t = text.toLowerCase(); const out = [];
  for (const [piece, words] of Object.entries(PIECE_WORDS)) if (words.some((w) => new RegExp(`\\b${w}\\b`, "i").test(t))) out.push(piece);
  return out;
}

/** What a claim asserts that must be backed by facts. */
export function claimAssertions(text) {
  const out = [];
  if (any(MATERIAL, text)) out.push("material");
  if (any(KING, text)) out.push("king");
  if (any(MATE, text)) out.push("mate");
  if (any(THREAT, text)) out.push("threat");
  return out;
}

function supports(assertion, fact, text) {
  const d = fact.data ?? {};
  if (assertion === "material") {
    const changes = (fact.kind === "material" && d.delta !== 0) || (fact.kind === "refutation" && d.capture && !d.recapturable) || fact.kind === "hanging" || fact.kind === "threat";
    if (!changes) return false;
    // A named piece (other than "material") must be one the fact is about.
    const named = piecesNamed(text).filter((p) => p !== "pawn" || /\b(peón|peon|peones|pawns?|bauern?)\b/i.test(text));
    if (!named.length) return true;
    return named.some((p) => (d.pieces ?? []).includes(p)) || (named.includes("pawn") && fact.kind === "material" && Math.abs(d.delta) >= 1);
  }
  if (assertion === "king") return (fact.kind === "king") || (fact.kind === "refutation" && (d.check || d.mate)) || fact.kind === "mate";
  if (assertion === "mate") return fact.kind === "mate" || (fact.kind === "refutation" && d.mate);
  if (assertion === "threat") return ["threat", "refutation", "hanging"].includes(fact.kind);
  return false;
}

/**
 * Checks Claude's claims against the facts.
 * @param {Array<{ text: string, fact_ids?: string[] }>} claims
 * @param {Array<{ id: string, kind: string, data: object }>} facts
 * @returns {{ ok: true, text: string } | { ok: false, reason: string, claim?: string }}
 */
export function verifyClaims(claims, facts, { maxClaims = 6 } = {}) {
  if (!Array.isArray(claims) || !claims.length) return { ok: false, reason: "no_claims" };
  if (claims.length > maxClaims) return { ok: false, reason: "too_many_claims" };
  const byId = new Map((facts ?? []).map((f) => [f.id, f]));
  for (const claim of claims) {
    const text = String(claim?.text ?? "").trim();
    if (!text) return { ok: false, reason: "empty_claim" };
    const ids = Array.isArray(claim.fact_ids) ? claim.fact_ids : [];
    const unknown = ids.filter((id) => !byId.has(id));
    if (unknown.length) return { ok: false, reason: "unknown_fact", claim: text };
    const cited = ids.map((id) => byId.get(id));
    for (const assertion of claimAssertions(text)) {
      if (!cited.some((f) => supports(assertion, f, text))) return { ok: false, reason: `unsupported_${assertion}`, claim: text };
    }
  }
  return { ok: true, text: claims.map((c) => String(c.text).trim()).join(" ") };
}

/** JSON schema fragment for a list of claims (the validator enforces the limits). */
export const CLAIMS_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: {
      text: { type: "string", description: "One sentence for the player." },
      fact_ids: { type: "array", items: { type: "string" }, description: "Ids of the facts this sentence rests on; empty only for advice or a question." },
    },
    required: ["text", "fact_ids"],
    additionalProperties: false,
  },
};

/** Rules added to every coach prompt that receives claim facts. */
export const CLAIMS_RULES = `Facts and claims:
- "claim_facts" lists numbered facts (F1, F2, ...) computed by replaying the engine lines. They are the only source
  for what happens on the board: material won or lost, threats, what the reply does, king safety, mate.
- Answer as "claims": one sentence each. Every sentence that says what a move does or why it is better or worse
  must cite in "fact_ids" the facts it rests on. Advice and questions to the player cite none and must not assert
  anything about the position.
- Never say that a side wins or loses material, that a king is exposed, that there is mate or a threat, unless a
  cited fact says so. If the facts do not explain why, say only what they show.
- Start from the engine's concrete line (the "line" fact): explain what happens in it, not what usually happens in
  such positions.`;

/** Rules for answers that report whether the engine line shows a concrete reason. */
export const CONCRETE_REASON_RULES = `Concrete reason:
- Set "concrete_reason" to true only when at least one claim cites a fact that shows concretely why the move is
  better or worse: material won or lost, a threat, a check or mate, a loose piece, or the king's safety.
- If no fact shows such a reason, set it to false and do not make one up: say only what the engine line shows. The
  app then tells the player that the line shows no concrete reason.`;
