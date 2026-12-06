/**
 * The coach's one brain: a single place that decides what the player works on, so /coach, /practice, /daily and
 * /strategy stop drawing their own conclusions.
 *
 * It reuses what already exists instead of adding a new model of the player:
 * - tactical patterns: the adaptive curriculum (shared/patterns/curriculum.js), which already reads each pattern's
 *   hypothesis, its holdout results and the transfer to real games, and picks a primary, a support and a
 *   maintenance item;
 * - strategy: each strategic theme is a candidate hypothesis of category "strategic_planning". Mistakes in real games
 *   make it a candidate; the Socratic find-plan answers (board reading right or wrong, move right or wrong) support
 *   or contradict it.
 *
 * Every rule is descriptive. No conclusion is causal and none is shown as certain.
 */
export const COACH_BRAIN_VERSION = "coach-brain-v1";

export const BRAIN_RULES = {
  // Find-plan answers needed before a strategic hypothesis can move from "candidate".
  minReadings: 4,
  // Board readings right less than this share: the theme is a real gap ("supported").
  supportedBelow: 0.5,
  // Readings and moves both right at least this share: the theme is not the gap ("contradicted").
  contradictedFrom: 0.75,
  // Session weights by curriculum slot.
  slotWeight: { primary: 3, support: 2, maintenance: 1 },
};

const share = (n, d) => (d ? Math.round((n / d) * 100) / 100 : null);

/** One strategic theme as a hypothesis: real-game evidence plus what the find-plan answers show. */
export function strategyHypothesis(theme, log = [], rules = BRAIN_RULES) {
  const answers = log.filter((e) => e.kind === "answer" && e.strategyTheme === theme.id);
  const readings = answers.filter((e) => typeof e.reasoningCorrect === "boolean");
  const readingsCorrect = readings.filter((e) => e.reasoningCorrect).length;
  const movesCorrect = answers.filter((e) => e.correct).length;
  const readingShare = share(readingsCorrect, readings.length);
  const moveShare = share(movesCorrect, answers.length);
  let status = "candidate";
  if (readings.length >= rules.minReadings) {
    if (readingShare < rules.supportedBelow) status = "supported";
    else if (readingShare >= rules.contradictedFrom && moveShare >= rules.contradictedFrom) status = "contradicted";
    else status = "tentative";
  }
  return { category: "strategic_planning", themeId: theme.id, status,
    evidence: { gameErrors: theme.errors ?? 0, per100: theme.per100 ?? null, answers: answers.length, movesCorrect,
      readings: readings.length, readingsCorrect, readingShare, moveShare } };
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
