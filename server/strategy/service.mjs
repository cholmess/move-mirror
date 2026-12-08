/**
 * Strategic coaching: themes of the player's quiet inaccuracies (see shared/strategy/themes.js), a lesson per
 * theme (static, in the UI), examples from their own games with the engine's better plan, and "find the plan"
 * positions for the daily session. Pure read of the pattern analysis rows; it never runs the engine.
 */
import { STRATEGY_RULES, lineSan, positionFacts, summarizeStrategy } from "../../shared/strategy/themes.js";
import { buildClaimFacts } from "../../shared/coach/claims.js";

export function createStrategyService({ patterns, explain = null }) {
  function rows() { return patterns.decisionRows(); }

  function example(e) {
    const r = e.row;
    return { gameId: r.gameId, ply: r.ply, moveNumber: r.moveNumber, fen: r.fen, lossCp: r.loss,
      color: e.facts.side, playedSan: e.facts.playedSan, bestLine: lineSan(r.fen, r.referencePv ?? [r.referenceUci]),
      facts: { pawns: e.facts.pawns, mobility: e.facts.mobility, shelter: e.facts.shelter, newIsolated: e.facts.newIsolated, newHoles: e.facts.newHoles } };
  }

  function summary() {
    const s = summarizeStrategy(rows());
    return { ...s, rules: STRATEGY_RULES,
      themes: s.themes.map(({ items, ...t }) => ({ ...t, examples: items.slice(0, STRATEGY_RULES.maxExamples).map(example),
        practicePositions: Math.min(items.length, STRATEGY_RULES.maxPracticePerTheme) })) };
  }

  /** Strategic positions for daily "find the plan" cards: themes with enough evidence, costliest first. */
  function drillRows() {
    const s = summarizeStrategy(rows());
    if (!s.enough) return [];
    return s.themes.filter((t) => t.errors >= STRATEGY_RULES.minThemeErrors)
      .flatMap((t) => t.items.slice(0, STRATEGY_RULES.maxPracticePerTheme).map((e) => ({ ...e.row, strategyTheme: t.id })));
  }

  /** Grounded wording of the better plan for one example, by game and ply. */
  async function explainExample(gameId, ply, locale) {
    const s = summarizeStrategy(rows());
    const item = s.themes.flatMap((t) => t.items).find((e) => e.row.gameId === gameId && e.row.ply === ply);
    if (!item) throw new Error("example_not_found");
    const ex = example(item);
    const facts = { theme: item.theme, side: ex.color, playedSan: ex.playedSan, bestSan: ex.bestLine[0], bestLine: ex.bestLine, ...ex.facts,
      position: positionFacts(ex.fen),
      claims: buildClaimFacts({ fen: item.row.fen, playedUci: item.row.moveUci, replyUci: item.row.replyPv?.length ? item.row.replyPv : item.row.replyUci ? [item.row.replyUci] : [], bestUci: item.row.referencePv ?? [item.row.referenceUci] }) };
    const llm = explain?.explainStrategy ? await explain.explainStrategy({ facts, locale }) : { status: "unavailable", text: null };
    return { facts, llm };
  }

  return { summary, drillRows, explainExample };
}
