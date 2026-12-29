import { SPARRING_REVIEW_VERSION } from "./constants.js";
import { rebuildChess } from "./chess-rules.js";
import { focusOf } from "./pressure.js";

export function classifyMomentForReview(evalResult, momentContext) {
  const status = evalResult?.status ?? evalResult?.evalFinalStatus ?? "unverified";
  const forcingReplyAllowed =
    momentContext.matchedPriorityPattern &&
    (status === "verified_best" || status === "verified_acceptable");
  const resolved =
    momentContext.agentCreated &&
    (status === "verified_best" || status === "verified_acceptable" || status === "playable_inexact");

  let explanationKey = "sparring.review.neutral";
  if (status === "unverified") {
    explanationKey = "sparring.review.unverified";
  } else if (momentContext.agentCreated && status === "incorrect") {
    explanationKey = momentContext.threat ? (momentContext.threat.kind === "mate" ? "sparring.review.missedMateThreat"
      : momentContext.threat.kind === "piece" ? "sparring.review.missedPieceThreat" : "sparring.review.missedForcingReply")
      : "sparring.review.missedForcingReply";
  } else if (momentContext.agentCreated && resolved) {
    explanationKey = "sparring.review.solidDefense";
  }

  return {
    evaluationStatus: status,
    matchedPriorityPattern: Boolean(momentContext.matchedPriorityPattern),
    forcingReplyAllowed,
    defensiveResource: momentContext.defensiveResource ?? null,
    hintUsed: Boolean(momentContext.hintUsed),
    explanationKey,
    explanationParams: momentContext.explanationParams
      ?? (momentContext.threat?.square ? { piece: momentContext.threat.piece, square: momentContext.threat.square } : {}),
    practises: momentContext.practises ?? [],
    agentCreated: Boolean(momentContext.agentCreated),
    resolved,
  };
}

export function buildSparringReview(session, evaluatedMoments) {
  const general = session.profileSnapshot?.patternId === "general-practice";
  const moments = evaluatedMoments.map((m) => ({
    ply: m.ply,
    fenBeforeMove: m.fenBeforeMove,
    playedMoveUci: m.playedMoveUci,
    playedMoveSan: m.playedMoveSan,
    ...classifyMomentForReview(m.evaluation, m),
    ...(general ? { explanationKey: "sparring.review.neutral" } : {}),
  }));

  // Moves the engine could not check count neither for nor against the player.
  const agentCreated = moments.filter((m) => m.agentCreated && m.evaluationStatus !== "unverified");
  const focus = focusOf(session.profileSnapshot).map(({ patternId }) => ({ patternId,
    moments: agentCreated.filter((m) => m.practises.includes(patternId)).length }));
  const resolved = agentCreated.filter((m) => m.resolved);
  const needsPractice = agentCreated.filter((m) => !m.resolved && m.evaluationStatus === "incorrect");

  return {
    version: SPARRING_REVIEW_VERSION,
    sessionId: session.id,
    completedAt: session.completedAt,
    result: session.result,
    termination: session.termination,
    practicedPatternId: session.profileSnapshot?.patternId ?? "allowed-forcing-reply",
    focus: general ? [] : focus,
    unverifiedCount: moments.filter((m) => m.evaluationStatus === "unverified").length,
    opportunityCount: agentCreated.length,
    resolvedCount: resolved.length,
    needsPracticeCount: needsPractice.length,
    keyMoments: [...(general ? moments : agentCreated)]
      .sort((a, b) => Number(b.evaluationStatus === "incorrect") - Number(a.evaluationStatus === "incorrect"))
      .slice(0, 3),
    moments,
    recommendationKey: !general && needsPractice.length
      ? "sparring.review.recommend.forcingReply"
      : "sparring.review.recommend.continue",
    doseEligible: false,
    transferEligible: false,
  };
}

export function userDecisionPlies(session) {
  const { san } = rebuildChess(session.startingFen, session.movesUci);
  const plies = [];
  for (let i = 0; i < session.movesUci.length; i += 1) {
    const startsWhite = session.startingFen.split(" ")[1] === "w";
    const isWhite = i % 2 === 0 ? startsWhite : !startsWhite;
    const isUser = session.userColor === "white" ? isWhite : !isWhite;
    if (!isUser) continue;
    plies.push({
      ply: i + 1,
      moveIndex: i,
      uci: session.movesUci[i],
      san: san[i],
    });
  }
  return plies;
}
