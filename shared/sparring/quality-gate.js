import { Chess } from "chess.js";
import { PIECE_VALUE, THREAT_GAIN, exchangeGain } from "./threats.js";
import { SPARRING_QUALITY_GATE_VERSION, STYLE_MAX_LOSS_CP } from "./constants.js";

function scoreCp(score) {
  if (!score) return null;
  if (score.mate != null) return score.mate > 0 ? 10_000 - score.mate : -10_000 - score.mate;
  return score.cp ?? null;
}

/** The moved queen or rook can be won outright. Offering to trade it is not hanging it. */
function hangsMajorPiece(fen, uci, agentColor) {
  try {
    const chess = new Chess(fen);
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const moved = chess.get(move.to);
    if (moved.type !== "q" && moved.type !== "r") return false;
    const won = move.captured ? PIECE_VALUE[move.captured] : 0;
    return exchangeGain(chess, move.to, agentColor === "white" ? "b" : "w") - won >= THREAT_GAIN;
  } catch {
    return false;
  }
}

export function lossVsBestCp(bestScore, candidateScore, agentColor) {
  const best = scoreCp(bestScore);
  const cand = scoreCp(candidateScore);
  if (best == null || cand == null) return null;
  return best - cand;
}

export function passesQualityGate({
  style,
  rank,
  bestScore,
  candidateScore,
  fen,
  uci,
  agentColor,
}) {
  const maxLoss = STYLE_MAX_LOSS_CP[style] ?? STYLE_MAX_LOSS_CP.balanced;
  const loss = lossVsBestCp(bestScore, candidateScore, agentColor);

  if (rank === 1) {
    return { eligible: true, reason: "engine_best", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
  }

  if (loss != null && loss > maxLoss) {
    return { eligible: false, reason: "exceeds_style_loss", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
  }

  const bestMate = bestScore?.mate;
  const candMate = candidateScore?.mate;
  if (bestMate != null && bestMate > 0 && (candMate == null || candMate <= 0)) {
    return { eligible: false, reason: "throws_away_mate", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
  }

  if (style === "instructional" && candMate != null && candMate < 0) {
    return { eligible: false, reason: "instructional_no_self_mate", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
  }

  if (hangsMajorPiece(fen, uci, agentColor)) {
    return { eligible: false, reason: "hangs_major_piece", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
  }

  return { eligible: true, reason: "within_style", lossVsBestCp: loss, version: SPARRING_QUALITY_GATE_VERSION };
}
