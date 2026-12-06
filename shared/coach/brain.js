/**
 * The coach's one brain: a single place that decides what the player works on, so /coach, /practice, /daily and
 * /strategy stop drawing their own conclusions.
 *
 * It reuses what already exists instead of adding a new model of the player:
 * - tactical patterns: the adaptive curriculum (shared/patterns/curriculum.js), which already reads each pattern's
 *   hypothesis, its holdout results and the transfer to real games, and picks a primary, a support and a
 *   maintenance item;
 * - strategy: each strategic theme is a candidate hypothesis of category "strategic_planning". Mistakes in real games
 *   make it a candidate; the Socratic find-plan answers on positions seen for the first time (board reading right or
 *   wrong, move right or wrong) support or contradict it. Repeated, revealed or blank answers never decide.
 *
 * Every rule is descriptive. No conclusion is causal and none is shown as certain.
 */
export const COACH_BRAIN_VERSION = "coach-brain-v2";

export const BRAIN_RULES = {
  // Different positions, each seen for the first time and not revealed, needed before a strategic hypothesis can
  // move from "candidate". Repeating one position is practice, not new evidence.
  minPositions: 4,
  // Only the most recent independent positions decide, so new misses reopen a hypothesis that was set aside.
  windowPositions: 8,
  // Board readings right less than this share: the theme is a real gap ("supported").
  supportedBelow: 0.5,
  // Readings and moves both right at least this share, on unseen positions: the theme is not the gap ("contradicted").
  contradictedFrom: 0.75,
  // Session weights by curriculum slot.
  slotWeight: { primary: 3, support: 2, maintenance: 1 },
};

const share = (n, d) => (d ? Math.round((n / d) * 100) / 100 : null);

/**
 * Splits a theme's answers into independent observations and practice. An observation is the first time a position
 * is answered (by priorReps when logged, else its first appearance in the log). A revealed first attempt burns the
 * position: it is neither mastery nor failure evidence. Later attempts at a known position are practice only. A board
 * reading counts only when every question was answered; a blank shows nothing.
 */
export function strategyEvidence(log, themeId) {
  const seen = new Set(); const observations = []; let practice = 0; let practiceCorrect = 0; let revealed = 0;
  for (const e of log) {
    if (e.kind !== "answer" || e.strategyTheme !== themeId) continue;
    const key = e.cardId ?? `${e.at}-${observations.length}`;
    const first = !seen.has(key) && (e.priorReps === undefined || e.priorReps === 0);
    seen.add(key);
    if (!first) { practice += 1; if (e.correct) practiceCorrect += 1; continue; }
    if (e.revealed) { revealed += 1; continue; }
    const reading = e.planAnswered === false || typeof e.reasoningCorrect !== "boolean" ? null : e.reasoningCorrect;
    observations.push({ cardId: e.cardId ?? null, at: e.at, move: Boolean(e.correct), reading });
  }
  return { observations, practice: { attempts: practice, correct: practiceCorrect }, revealed };
}

/**
 * One strategic theme as a hypothesis, kept apart by stage: real games (where it comes from), understanding (board
 * readings on unseen positions), practice (repeated positions, never used to decide) and generalization/transfer
 * (not measured yet for strategy, so never claimed).
 */
export function strategyHypothesis(theme, log = [], rules = BRAIN_RULES) {
  const { observations, practice, revealed } = strategyEvidence(log, theme.id);
  const recent = observations.slice(-rules.windowPositions);
  const readings = recent.filter((o) => o.reading !== null);
  const readingsCorrect = readings.filter((o) => o.reading).length;
  const movesCorrect = recent.filter((o) => o.move).length;
  const readingShare = share(readingsCorrect, readings.length);
  const moveShare = share(movesCorrect, recent.length);
  let status = "candidate";
  if (readings.length >= rules.minPositions) {
    if (readingShare < rules.supportedBelow) status = "supported";
    else if (readingShare >= rules.contradictedFrom && moveShare >= rules.contradictedFrom) status = "contradicted";
    else status = "tentative";
  }
  return { category: "strategic_planning", themeId: theme.id, status,
    evidence: { gameErrors: theme.errors ?? 0, per100: theme.per100 ?? null,
      positions: recent.length, totalPositions: observations.length, movesCorrect, moveShare,
      readings: readings.length, readingsCorrect, readingShare, unanswered: recent.length - readings.length,
      practice, revealed,
      stages: { understanding: readings.length ? "measured" : "missing", practice: practice.attempts ? "measured" : "missing",
        generalization: "not_measured", transfer: "not_measured" } } };
}

/** The strategic theme to work on: supported first, then candidates by real-game errors; contradicted ones wait. */
export function pickStrategyTheme(hypotheses, preferred = null) {
  const open = hypotheses.filter((h) => h.status !== "contradicted");
  const rank = { supported: 0, tentative: 1, candidate: 2 };
  const sorted = [...open].sort((a, b) => rank[a.status] - rank[b.status]
    || (a.themeId === "plan") - (b.themeId === "plan") // "plan" is the catch-all theme
    || b.evidence.gameErrors - a.evidence.gameErrors);
  if (preferred && open.some((h) => h.themeId === preferred) && sorted[0]?.status !== "supported") return preferred;
  return sorted[0]?.themeId ?? null;
}

/**
 * Builds the brain from the pattern summary (patterns with curriculum + hypothesis, and the curriculum plan), the
 * strategy summary and the daily training log.
 */
export function buildCoachBrain({ patternSummary, strategySummary = null, log = [], rules = BRAIN_RULES }) {
  const patterns = new Map((patternSummary?.patterns ?? []).map((p) => [p.id, p]));
  const plan = patternSummary?.curriculum ?? [];
  const slot = (name) => {
    const row = plan.find((r) => r.slot === name); if (!row) return null;
    const p = patterns.get(row.patternId);
    return { patternId: row.patternId, slot: name, action: row.action, reasonKey: row.reasonKey,
      hypothesis: p?.hypothesis ? { category: p.hypothesis.category, statement: p.hypothesis.statement, status: p.hypothesis.status, confidence: p.hypothesis.confidence } : null,
      evidence: { errors: p?.errors ?? 0, games: p?.games ?? 0 } };
  };
  const tactical = { primary: slot("primary"), support: slot("support"), maintenance: slot("maintenance") };

  const themes = (strategySummary?.themes ?? []).filter((t) => (t.errors ?? 0) > 0);
  const strategyHypotheses = themes.map((t) => strategyHypothesis(t, log, rules));
  const themeId = pickStrategyTheme(strategyHypotheses, strategySummary?.focus ?? null);

  // Session weights: the curriculum slots lead, every other pattern keeps its weight from real-game errors.
  const weights = {};
  for (const p of patterns.values()) if (p.status !== "no_evidence") weights[p.id] = p.errors ?? 0;
  for (const s of Object.values(tactical)) if (s) weights[s.patternId] = ((weights[s.patternId] ?? 0) + 1) * rules.slotWeight[s.slot];

  return { version: COACH_BRAIN_VERSION, tactical,
    strategy: { themeId, hypothesis: strategyHypotheses.find((h) => h.themeId === themeId) ?? null, hypotheses: strategyHypotheses },
    weights, preferredFocus: tactical.primary?.patternId ?? null };
}
