/**
 * Which engine verdicts are shown to the player as errors.
 *
 * Stockfish at a small budget is not infallible: a shallow search can see a loss that disappears with more depth,
 * and a large loss in a position that is already decided teaches nothing. So, before a move is shown as an error:
 *  1. Every move the shallow search flags (loss >= ERROR_FLOOR_CP or a missed mate) is searched again with the deep
 *     budget (server/evaluator.mjs). The deep result is the verdict; the shallow one is kept only for the record.
 *  2. The verdict compares the played move with the engine's best alternative at the same root and depth (two
 *     searches, the played one restricted with `searchmoves`). It is shown only when it is clear:
 *       - confirmed at the deep budget,
 *       - the loss reaches the player's threshold,
 *       - the position was not already decided: after the played move the player is still clearly winning
 *         ("still_winning", except for a missed mate in 3 or fewer), or even the best alternative was clearly
 *         lost ("already_lost"),
 *       - not a borderline case: a deep loss just over the threshold that the shallow search did not flag.
 *     Anything else is "unclear" and is not shown as an error, nor used for patterns, contexts, openings or plans.
 * Version: clear-error-v1.
 */
export const CLARITY_RULES = Object.freeze({
  id: "clear-error-v1",
  errorFloorCp: 35,       // shallow loss from which a move is re-analysed with the deep budget
  decidedCp: 300,         // +3: still clearly winning after the move / -3: already clearly lost with the best move
  borderlineCp: 20,       // deep loss within this margin over the threshold needs the shallow search to agree
  shortMate: 3,           // a missed mate in this many moves or fewer is shown even when the player stays winning
});

/** Score from the mover's point of view as a number; mates are large. */
function numeric(score) {
  if (!score) return null;
  if (Number.isFinite(score.numeric)) return score.numeric;
  if (Number.isFinite(score.mate)) return score.mate > 0 ? 100_000 - score.mate : -100_000 - score.mate;
  return Number.isFinite(score.cp) ? score.cp : null;
}

/** The best line mates and the played one does not. */
export function missesMate(best, played) {
  const bm = best?.score?.mate; const pm = played?.score?.mate;
  return Number.isFinite(bm) && bm > 0 && !(Number.isFinite(pm) && pm > 0);
}

/** Whether the shallow verdict flags this move, so it must be confirmed with the deep budget. */
export function flaggedForConfirmation({ cpLoss, best, played }, rules = CLARITY_RULES) {
  return (Number.isFinite(cpLoss) && cpLoss >= rules.errorFloorCp) || missesMate(best, played);
}

/**
 * Whether an evaluated move is a clear error for a player with this threshold.
 * @param {object} input
 * @param {number|null} input.cpLoss final (deep when confirmed) loss of the played move against the best alternative
 * @param {object} input.best final best line ({ score })
 * @param {object} input.played final played line ({ score })
 * @param {boolean} input.confirmed the final verdict comes from the deep budget
 * @param {number|null} [input.shallowLoss] loss at the shallow budget
 * @param {number} input.lossThreshold centipawns that make a move an error for this player
 * @returns {{ error: boolean, clear: boolean, reason: string|null }}
 *   error: the final verdict reaches the threshold (or misses a mate); clear: it may be shown.
 *   reason: why an error is not clear; null when clear or not an error.
 */
export function assessError({ cpLoss, best, played, confirmed, shallowLoss = null, lossThreshold }, rules = CLARITY_RULES) {
  const mate = missesMate(best, played);
  const error = mate || (Number.isFinite(cpLoss) && cpLoss >= lossThreshold);
  if (!error) return { error: false, clear: false, reason: null };
  if (!confirmed) return { error, clear: false, reason: "not_confirmed" };
  const playedScore = numeric(played?.score); const bestScore = numeric(best?.score);
  // A short forced mate is a fact, not a judgement: missing it is shown even when the player stays winning.
  const shortMateMissed = mate && best.score.mate <= rules.shortMate;
  if (!shortMateMissed && playedScore !== null && playedScore >= rules.decidedCp) return { error, clear: false, reason: "still_winning" };
  if (bestScore !== null && bestScore <= -rules.decidedCp) return { error, clear: false, reason: "already_lost" };
  if (!mate && cpLoss < lossThreshold + rules.borderlineCp && !(Number.isFinite(shallowLoss) && shallowLoss >= lossThreshold)) {
    return { error, clear: false, reason: "borderline" };
  }
  return { error, clear: true, reason: null };
}

/**
 * Whether a move that is not an error is still worth teaching from (quiet inaccuracies for plans and openings):
 * the position was not decided. Rows of decided positions are marked "unclear" and are not used.
 */
export function decidedPosition({ best, played }, rules = CLARITY_RULES) {
  const playedScore = numeric(played?.score); const bestScore = numeric(best?.score);
  if (playedScore !== null && playedScore >= rules.decidedCp) return "still_winning";
  if (bestScore !== null && bestScore <= -rules.decidedCp) return "already_lost";
  return null;
}
