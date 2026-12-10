/**
 * Study cycle (shared/coach/cycle.js): an 8- or 12-week plan in four-week blocks, each closed by a monthly review.
 * The cycle lives in the daily store under `cycles`, so the weekly plan and "Cálculo serio" can read the block in
 * force. It never writes pattern mastery, transfer cohorts or the validation ledger.
 */
import { randomUUID } from "node:crypto";
import { CYCLE_RULES, CYCLE_VERSION, createCycle, cycleNow, monthlyReview, applyReview } from "../../shared/coach/cycle.js";
import { isoWeek } from "../../shared/daily/metrics.js";

const MAX_PAST = 6;

export function createCycleService({ store, patterns, daily, now = () => Date.now() }) {
  const cycles = () => store.read().cycles ?? { current: null, past: [] };
  const calcSessions = () => store.read().calc?.sessions ?? [];

  /** Patterns and themes the coach would take next, best first (the coach brain, then real-game errors). */
  function candidates() {
    const { value: brain } = daily.coachBrain();
    const t = brain.tactical;
    const byErrors = (patterns.summary().patterns ?? []).filter((p) => p.status !== "no_evidence" && (p.errors ?? 0) > 0)
      .sort((a, b) => (b.errors ?? 0) - (a.errors ?? 0)).map((p) => p.id);
    const patternIds = [...new Set([t.primary?.patternId, t.support?.patternId, t.maintenance?.patternId, ...byErrors].filter(Boolean))];
    const rank = { supported: 0, tentative: 1, candidate: 2 };
    const open = brain.strategy.hypotheses.filter((h) => h.status !== "contradicted")
      .sort((a, b) => rank[a.status] - rank[b.status] || (a.themeId === "plan") - (b.themeId === "plan") || b.evidence.gameErrors - a.evidence.gameErrors);
    const themeIds = [...new Set([brain.strategy.themeId, ...open.map((h) => h.themeId)].filter(Boolean))];
    return { patternIds, themeIds };
  }

  function data() {
    const state = store.read();
    return { rows: patterns.decisionRows(), games: daily.playerGames(), log: state.log ?? [], reviews: state.reviews ?? {}, calcSessions: calcSessions() };
  }

  /** What a new cycle would start from: the week's locked focus when there is one, so starting changes nothing today. */
  function proposal(weeks = CYCLE_RULES.defaultWeeks) {
    const week = store.read().plans?.[isoWeek(now())] ?? {};
    const next = candidates();
    return createCycle({ id: null, weeks, patternId: week.patternId ?? next.patternIds[0] ?? null, themeId: week.strategyTheme ?? next.themeIds[0] ?? null,
      format: daily.formatNow(), ...data(), now: now() });
  }

  /** The block in force so far, or the review due: the same numbers the monthly review will use. */
  function reviewOf(cycle, blockIndex) {
    return monthlyReview({ cycle, blockIndex, ...data(), calcPerWeek: daily.formatNow().calcPerWeek, next: candidates(), now: now() });
  }

  function overview() {
    const { current, past } = cycles();
    const at = cycleNow(current, now());
    return {
      version: CYCLE_VERSION, rules: CYCLE_RULES,
      current: current && at ? { ...current, now: at, progress: reviewOf(current, at.blockIndex) } : null,
      proposal: current && at ? null : proposal(),
      past: (past ?? []).map((c) => ({ id: c.id, weeks: c.weeks, startedAt: c.startedAt, finishedAt: c.finishedAt, abandoned: Boolean(c.abandoned), goal: c.goal,
        blocks: c.blocks.map((b) => ({ index: b.index, phase: b.phase, patternId: b.patternId ?? null, themeId: b.themeId ?? null,
          review: b.review ? { improved: b.review.improved, notYet: b.review.notYet, tactical: b.review.tactical?.verdict ?? null, strategy: b.review.strategy?.verdict ?? null, applied: b.review.applied } : null })) })),
    };
  }

  function start(input = {}) {
    if (cycleNow(cycles().current, now())) throw new Error("cycle_active");
    const weeks = Number(input.weeks);
    const goal = typeof input.goal === "string" ? input.goal.replace(/\s+/g, " ").trim().slice(0, 280) || null : null;
    const base = proposal(CYCLE_RULES.lengths.includes(weeks) ? weeks : CYCLE_RULES.defaultWeeks);
    const cycle = { ...base, id: randomUUID(), goal };
    store.mutate((s) => {
      s.cycles ??= { current: null, past: [] };
      if (s.cycles.current) s.cycles.past = [...(s.cycles.past ?? []), s.cycles.current].slice(-MAX_PAST);
      s.cycles.current = cycle;
      lockWeek(s, cycle.blocks[0]);
    });
    return overview();
  }

  /** The week in course follows the block's focus and theme from now on. */
  function lockWeek(s, block) {
    const week = isoWeek(now());
    s.plans ??= {};
    s.plans[week] = { ...(s.plans[week] ?? {}),
      ...(block.patternId ? { patternId: block.patternId, setAt: s.plans[week]?.patternId === block.patternId ? s.plans[week].setAt : new Date(now()).toISOString() } : {}),
      ...(block.themeId ? { strategyTheme: block.themeId } : {}) };
  }

  function review() {
    const current = cycles().current; const at = cycleNow(current, now());
    if (!at) throw new Error("no_cycle");
    if (!at.reviewDue) throw new Error("review_not_due");
    return reviewOf(current, at.blockIndex);
  }

  function closeReview(input = {}) {
    const current = cycles().current; const at = cycleNow(current, now());
    if (!at) throw new Error("no_cycle");
    if (!at.reviewDue) throw new Error("review_not_due");
    const result = reviewOf(current, at.blockIndex);
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) || null : null;
    const next = applyReview(current, result, { apply: input.apply !== false, note, now: now() });
    store.mutate((s) => {
      if (next.finishedAt) { s.cycles.past = [...(s.cycles.past ?? []), next].slice(-MAX_PAST); s.cycles.current = null; }
      else { s.cycles.current = next; lockWeek(s, next.blocks[at.blockIndex + 1]); }
    });
    return overview();
  }

  function end() {
    const current = cycles().current;
    if (!current) throw new Error("no_cycle");
    store.mutate((s) => { s.cycles.past = [...(s.cycles.past ?? []), { ...current, abandoned: true, finishedAt: new Date(now()).toISOString() }].slice(-MAX_PAST); s.cycles.current = null; });
    return overview();
  }

  return { overview, start, review, closeReview, end };
}
