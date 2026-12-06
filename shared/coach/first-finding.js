/**
 * The first thing the coach tells a new player, right after their games are analysed: one finding from their own
 * games, why it matters, a tentative hypothesis about the thinking behind it, and three of their own positions to
 * test it together. Every sentence is backed by counts from the verified decisions. When the evidence is thin the
 * finding says so instead of inventing a diagnosis.
 */
import { Chess } from "chess.js";

export const FIRST_FINDING_VERSION = "first-finding-v1";
export const FIRST_RULES = {
  // Analysed games before anything is claimed.
  minGames: 10,
  // Positions in the first session.
  positions: 3,
  // Mistakes with a known reply needed before a hypothesis about the reply is offered.
  minWithReply: 4,
  // Share of those replies that hit the moved piece directly (capture it, or check) for the "reply search" hypothesis;
  // at most 1 - this share for "consequence evaluation". In between, the hypothesis stays open.
  directShare: 0.6,
};

function play(chess, uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci ?? "")) return null;
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

/**
 * Did the punishing reply hit the move directly: capture the piece that just moved, or give check? A capture somewhere
 * else (or a quiet reply) means the move left something behind. null when it cannot be replayed. This discriminates
 * even for patterns whose definition already implies a capture.
 */
export function replyWasDirect(row) {
  if (!row?.fen || !row.moveUci || !row.replyUci) return null;
  let chess; try { chess = new Chess(row.fen); } catch { return null; }
  const move = play(chess, row.moveUci); if (!move) return null;
  const reply = play(chess, row.replyUci); if (!reply) return null;
  return Boolean((reply.captured && reply.to === move.to) || /[+#]/.test(reply.san));
}

/** Up to n positions of the pattern, from different games first, most costly first. */
export function pickPositions(rows, n = FIRST_RULES.positions) {
  const usable = rows.filter((r) => r.fen && r.referenceUci && r.referenceUci !== r.moveUci)
    .sort((a, b) => (b.loss ?? 0) - (a.loss ?? 0));
  const out = []; const games = new Set();
  for (const r of usable) if (out.length < n && !games.has(r.gameId)) { out.push(r); games.add(r.gameId); }
  for (const r of usable) if (out.length < n && !out.includes(r)) out.push(r);
  return out;
}

/**
 * Builds the finding. `summary` is the pattern summary (patterns with errors, games, opportunities, ratePer100,
 * status), `rows` the verified decisions, `preferred` the coach brain's primary pattern.
 */
export function buildFirstFinding({ summary, rows, preferred = null, rules = FIRST_RULES }) {
  const analyzedGames = summary?.analyzedGames ?? 0;
  const decisions = rows.length;
  const base = { version: FIRST_FINDING_VERSION, analyzedGames, decisions, rules: { minGames: rules.minGames } };
  if (analyzedGames < rules.minGames) return { ...base, status: "not_enough" };
  const recurrent = (summary.patterns ?? []).filter((p) => p.status === "recurrent");
  if (!recurrent.length) return { ...base, status: "no_pattern" };
  const pattern = recurrent.find((p) => p.id === preferred) ?? [...recurrent].sort((a, b) => b.errors - a.errors)[0];
  const own = rows.filter((r) => r.patternId === pattern.id);
  const allMistakes = rows.filter((r) => r.patternId).length;

  // Tentative hypothesis: only when the replies that punished the player say something clear.
  const replies = own.map(replyWasDirect).filter((v) => v !== null);
  const direct = replies.filter(Boolean).length;
  const evidence = { withReply: replies.length, direct, elsewhere: replies.length - direct };
  let category = "insufficient_evidence";
  if (replies.length >= rules.minWithReply) {
    if (direct / replies.length >= rules.directShare) category = "reply_search";
    else if (direct / replies.length <= 1 - rules.directShare) category = "consequence_evaluation";
  }
  const hypothesis = { category, status: "tentative", evidence };
  const positions = pickPositions(own, rules.positions);
  return { ...base, status: "ok",
    pattern: { id: pattern.id, errors: pattern.errors, games: pattern.games, opportunities: pattern.opportunities ?? null,
      ratePer100: pattern.ratePer100 == null ? null : Math.round(pattern.ratePer100 * 10) / 10,
      shareOfMistakes: allMistakes ? Math.round((pattern.errors / allMistakes) * 100) : null, fromCurriculum: pattern.id === preferred },
    hypothesis,
    positions: positions.map((r) => ({ gameId: r.gameId, moveNumber: r.moveNumber ?? null, fen: r.fen })),
    positionRows: positions };
}
