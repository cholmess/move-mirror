import { classifyFromLayers } from "../shared/evaluation/pipeline.js";
import { shouldEscalate, analysisIncomplete, inBand } from "../shared/evaluation/escalation.js";
import { LEVEL_RULES } from "../shared/coach/level.js";
import { flaggedForConfirmation } from "../shared/evaluation/clarity.js";

export const STRATEGIC_ESCALATION = Object.freeze({ id: "strategic-strong-v1", band: LEVEL_RULES.deepBand });
import {
  BUDGET_SHALLOW,
  BUDGET_DEEP,
  EVAL_CRITERION_ID,
  EVAL_PIPELINE_VERSION,
} from "../shared/evaluation/budgets.js";
import { makeCacheKey } from "./cache.js";

function baseKeyInput(fen, uci, engineSha256) {
  return {
    fen,
    uci,
    engineSha256,
    threads: BUDGET_SHALLOW.threads,
    hashMb: BUDGET_SHALLOW.hashMb,
    criterion: EVAL_CRITERION_ID,
    pipeline: EVAL_PIPELINE_VERSION,
  };
}

export async function runEvaluation({
  fen,
  playedUci,
  referenceBestUci,
  engine,
  cache,
  metrics,
  signal,
  deepStrategic = false,
}) {
  const t0 = Date.now();
  const engineSha256 = engine.engineSha256;

  // Strong players (shared/coach/level.js) get quiet inaccuracies confirmed at the deep budget; their final
  // result is cached apart so it never reuses a shallow-only verdict.
  const finalKeyInput = {
    ...baseKeyInput(fen, playedUci, engineSha256),
    budgetId: "final",
    ...(deepStrategic ? { pipeline: `${EVAL_PIPELINE_VERSION}+${STRATEGIC_ESCALATION.id}` } : {}),
  };
  const cachedFinal = cache.getFinal(finalKeyInput);
  if (cachedFinal.entry) {
    metrics.recordHit();
    const entry = cachedFinal.entry;
    // Verdicts cached before a slower forced mate counted as good; the engine numbers in them are still valid.
    const slowerMate = entry.status === "incorrect" && entry.best?.score?.mate > 0 && entry.played?.score?.mate > 0;
    return { ...entry, ...(slowerMate ? { status: "verified_acceptable", evalFinalStatus: "verified_acceptable" } : {}), cacheHit: true };
  }
  metrics.recordMiss();

  const shallowKeyInput = {
    ...baseKeyInput(fen, playedUci, engineSha256),
    budgetId: BUDGET_SHALLOW.id,
  };

  let shallow = cache.getShallow(shallowKeyInput).entry;
  if (!shallow) {
    const raw = await engine.evaluatePair(fen, playedUci, BUDGET_SHALLOW, signal);
    shallow = {
      budgetId: BUDGET_SHALLOW.id,
      ...raw,
    };
    cache.setShallow(shallowKeyInput, shallow);
  } else {
    metrics.recordHit();
  }

  const shallowIncomplete = analysisIncomplete(shallow.best) || analysisIncomplete(shallow.played);

  const esc = shouldEscalate({
    cpLoss: shallow.cpLoss,
    best: shallow.best,
    played: shallow.played,
    playedUci,
    shallowIncomplete,
    referenceBestUci,
  });
  if (!esc.escalate && deepStrategic && inBand(shallow.cpLoss, STRATEGIC_ESCALATION.band)) {
    esc.escalate = true; esc.reason = "strategic_strong_player";
  }
  // Every move the shallow search flags as an error is confirmed with the deep budget before it is shown
  // (shared/evaluation/clarity.js). A best move or a small loss stays at the shallow budget.
  if (!esc.escalate && flaggedForConfirmation(shallow)) {
    esc.escalate = true; esc.reason = "flagged_error";
  }

  let deep = null;
  let escalated = false;
  let escalationReason = null;

  if (esc.escalate) {
    escalated = true;
    escalationReason = esc.reason;
    metrics.recordEscalation();

    const deepKeyInput = {
      ...baseKeyInput(fen, playedUci, engineSha256),
      budgetId: BUDGET_DEEP.id,
    };
    deep = cache.getDeep(deepKeyInput).entry;
    if (!deep) {
      const rawDeep = await engine.evaluatePair(fen, playedUci, BUDGET_DEEP, signal);
      deep = {
        budgetId: BUDGET_DEEP.id,
        ...rawDeep,
      };
      cache.setDeep(deepKeyInput, deep);
    } else {
      metrics.recordHit();
    }
  }

  const { initialStatus, finalStatus, cpLoss, layer } = classifyFromLayers({
    fen,
    playedUci,
    referenceBestUci,
    shallow,
    deep,
  });

  const usedLayer = layer === "deep" ? deep : shallow;
  const evalBudgetId = layer === "deep" ? BUDGET_DEEP.id : BUDGET_SHALLOW.id;
  const nodesUsed =
    layer === "deep" ? BUDGET_DEEP.nodes * 2 : BUDGET_SHALLOW.nodes * 2;

  const response = {
    ok: true,
    status: finalStatus,
    verified: finalStatus !== "unverified",
    cpLoss,
    best: usedLayer.best,
    played: usedLayer.played,
    opponentReplyUci: usedLayer.opponentReplyUci ?? null,
    engineVersion: engine.engineVersion,
    engineSha256,
    evalBudgetId,
    evalInitialBudgetId: BUDGET_SHALLOW.id,
    evalFinalBudgetId: evalBudgetId,
    evalEscalated: escalated,
    evalEscalationReason: escalationReason,
    evalShallowCpLoss: shallow.cpLoss ?? null,
    evalInitialStatus: initialStatus,
    evalFinalStatus: finalStatus,
    evalCriterionVersion: EVAL_CRITERION_ID,
    evalPipelineVersion: EVAL_PIPELINE_VERSION,
    nodesUsed,
    cacheHit: false,
    cacheKey: makeCacheKey(finalKeyInput),
    error: null,
  };

  cache.setFinal(finalKeyInput, response);
  metrics.recordDuration(Date.now() - t0);
  return response;
}
