/**
 * What an opponent move asks of the player: the threats it creates (shared/sparring/threats.js), how many replies
 * hold, which defensive idea the engine's best reply uses, and which of the player's recurrent mistakes it practises.
 */
import { Chess } from "chess.js";
import { SPARRING_PRESSURE_VERSION } from "./constants.js";
import { countSafeReplies, defensiveResource, threatsAfter, PIECE_VALUE } from "./threats.js";
import { positionContext } from "../patterns/detect.js";

const NARROW_REPLIES = 3;

function material(chess) {
  let sum = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.type !== "k") sum += PIECE_VALUE[p.type];
  return sum;
}

function play(chess, uci) {
  try { return uci ? chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }) : null; } catch { return null; }
}

/** Whether a move practises a recurrent mistake (ids from shared/patterns/catalog.js and the CCT lesson). */
const PRACTISES = {
  "piece-loss": (f) => f.threats.some((t) => t.fresh && t.kind === "piece" && PIECE_VALUE[t.piece] >= 3),
  "forcing-reply": (f) => f.givesCheck || f.threatensMate || f.threatensMaterial,
  "allowed-forcing-reply": (f) => f.givesCheck || f.threatensMate || f.threatensMaterial,
  "missed-capture": (f) => f.offersCapture,
  "closed-center": (f) => f.closedCenter,
  "endgame-decisions": (f) => f.headsToEndgame,
};
/** Mistakes the opponent can put in front of the player. A missed mate is not one: a good opponent does not allow mates. */
export const PRACTISABLE_PATTERNS = Object.freeze(Object.keys(PRACTISES));

/** The mistakes a session practises: the player's own when known, else the lesson's. */
export function focusOf(profile = {}) {
  const own = (profile.focus ?? []).filter((f) => PRACTISES[f.patternId]);
  return own.length ? own : [{ patternId: PRACTISES[profile.patternId] ? profile.patternId : "allowed-forcing-reply", weight: 1 }];
}

export function extractPressureFeatures(fen, agentUci, _userColor, profile = {}, pvUci = []) {
  const before = new Chess(fen);
  const chess = new Chess(fen);
  const move = play(chess, agentUci);
  const base = { givesCheck: false, threats: [], threatensMate: false, threatensMaterial: false, createsNarrowDefense: false,
    safeRepliesCount: null, offersCapture: false, closedCenter: false, headsToEndgame: false, likelyDefensiveResource: null,
    practises: [], matchesPriorityPattern: false, matchesWeakDefenseResource: false, repeatsRecentMotif: false, motif: "", version: SPARRING_PRESSURE_VERSION };
  if (!move) return base;
  const after = chess.fen();
  const givesCheck = chess.inCheck();
  const threats = chess.isGameOver() ? [] : threatsAfter(fen, after);
  const fresh = threats.filter((t) => t.fresh);
  const demanding = !chess.isGameOver() && (givesCheck || fresh.length > 0);
  const safeRepliesCount = demanding ? countSafeReplies(after) : null;

  // The engine's own reply shows what the player has to find.
  const line = new Chess(after);
  const reply = pvUci[0] === agentUci ? play(line, pvUci[1]) : null;
  const recapture = Boolean(move.captured) && reply?.to === move.to;
  if (reply && !line.isGameOver()) play(line, pvUci[2]);
  const afterContext = positionContext(line.fen());

  const features = {
    ...base,
    givesCheck,
    threats: threats.map(({ kind, square = null, piece = null, san, gain, fresh: isFresh }) => ({ kind, square, piece, san, gain, fresh: isFresh })),
    threatensMate: threats.some((t) => t.kind === "mate"),
    threatensMaterial: fresh.some((t) => t.kind !== "mate"),
    safeRepliesCount,
    createsNarrowDefense: safeRepliesCount !== null && safeRepliesCount >= 1 && safeRepliesCount <= NARROW_REPLIES,
    offersCapture: Boolean(reply?.captured) && PIECE_VALUE[reply.captured] >= 3 && !recapture,
    closedCenter: positionContext(after).closed,
    headsToEndgame: afterContext.endgame && (positionContext(fen).endgame || material(before) - material(line) >= 6),
    likelyDefensiveResource: demanding ? defensiveResource(after, reply ? pvUci[1] : null, fresh, move.to) : null,
  };
  features.practises = focusOf(profile).map((f) => f.patternId).filter((id) => PRACTISES[id](features));
  features.matchesPriorityPattern = features.practises.length > 0;
  features.matchesWeakDefenseResource = features.likelyDefensiveResource !== null
    && (profile.defenseResourceNeeds?.[features.likelyDefensiveResource] ?? 0) >= 0.55;
  features.motif = `${givesCheck ? "c" : ""}${features.threatensMate ? "m" : ""}${features.threatensMaterial ? "t" : ""}${features.offersCapture ? "o" : ""}`;
  features.repeatsRecentMotif = features.motif.length > 0 && (profile.recentMotifs ?? []).slice(-2).filter((m) => m === features.motif).length === 2;
  return features;
}

export function pressureTargetScore(features, profile = {}) {
  let score = 0;
  for (const { patternId, weight } of focusOf(profile)) if (features.practises.includes(patternId)) score += 3 * weight;
  if (features.matchesWeakDefenseResource) score += 1.5;
  if (features.threatensMate) score += 1.2;
  if (features.threatensMaterial) score += 1;
  if (features.createsNarrowDefense) score += 1;
  if (features.givesCheck) score += 0.3;
  // The same trick three times in a row stops being practice.
  if (features.repeatsRecentMotif) score -= 1.5;
  return Math.max(0, score);
}
