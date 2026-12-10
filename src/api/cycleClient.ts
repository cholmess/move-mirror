/** Study cycle: an 8- or 12-week plan in four-week blocks with a monthly review (shared/coach/cycle.js). */
export type CyclePhase = "foundation" | "consolidate" | "transfer";
export type TacticalVerdict = "achieved" | "better" | "same" | "worse" | "not_enough";
export type StrategyVerdict = "achieved" | "better" | "not_yet" | "not_enough";
export type CalcCheck = "candidates" | "defence" | "evaluation" | "decision";
export interface Rate { games: number; decisions: number; errors: number; per100: number | null }
export interface Reading { readings: number; correct: number; share: number | null; moves: number; movesCorrect: number }
export interface CalcRate { sessions: number; positions: number; checks: Record<CalcCheck, { scored: number; ok: number; share: number | null }> }
export type CycleChange =
  | { kind: "focus_next"; from: string; to: string }
  | { kind: "focus_keep_maintain" | "focus_keep_working" | "focus_keep_volume" | "focus_keep_method"; patternId: string }
  | { kind: "focus_keep_data"; patternId: string; games: number; gamesTarget: number }
  | { kind: "calc_more"; patternId: string; perWeek: number }
  | { kind: "theme_next"; from: string; to: string }
  | { kind: "theme_new"; to: string }
  | { kind: "theme_keep"; themeId: string }
  | { kind: "theme_keep_data"; themeId: string; readings: number; needed: number }
  | { kind: "calc_habit"; check: CalcCheck }
  | { kind: "days_down"; to: number; done: number; target: number }
  | { kind: "days_up"; to: number }
  | { kind: "review_games"; done: number; total: number };
export interface MonthlyReview {
  version: string; blockIndex: number; phase: CyclePhase; from: string; to: string; weeks: number; last: boolean;
  tactical: null | { patternId: string; baseline: Rate; block: Rate; target: number | null; verdict: TacticalVerdict };
  strategy: null | { themeId: string; baseline: Reading; block: Reading; target: number; verdict: StrategyVerdict };
  calc: CalcRate & { target: number; weakest: CalcCheck | null; baseline: CalcRate };
  habit: { days: number; target: number; adherence: number; games: number; gamesTarget: number; reviews: { done: number; total: number } };
  rating: { before: number | null; after: number | null };
  improved: string[]; notYet: string[]; changes: CycleChange[];
  nextBlock: null | { patternId: string | null; themeId: string | null; calcBonus: number; trainingDays: number; phase: CyclePhase };
}
export interface CycleBlock {
  index: number; phase: CyclePhase; startsAt: string; endsAt: string;
  patternId?: string | null; themeId?: string | null; calcBonus?: number; trainingDays?: number;
  review: null | (MonthlyReview & { applied: boolean; note: string | null; at: string });
}
export interface CycleNow { id: string; week: number; weeks: number; blockIndex: number; blocks: number; phase: CyclePhase; patternId: string | null; themeId: string | null;
  calcBonus: number; trainingDays: number; reviewDue: boolean; blockEndsAt: string }
export interface Cycle {
  version: string; id: string | null; weeks: number; startedAt: string; endsAt: string; goal: string | null; finishedAt: string | null;
  level: { band: string | null; level: number | null };
  baseline: { from: string; tactical: null | (Rate & { patternId: string }); strategy: null | (Reading & { themeId: string }); calc: CalcRate; rating: number | null };
  objectives: { tactical: null | { patternId: string; target: number | null }; strategy: null | { themeId: string; target: number };
    calc: { sessions: number; checkTarget: number }; habit: { daysPerWeek: number } };
  blocks: CycleBlock[];
}
export interface PastCycle { id: string; weeks: number; startedAt: string; finishedAt: string | null; abandoned: boolean; goal: string | null;
  blocks: Array<{ index: number; phase: CyclePhase; patternId: string | null; themeId: string | null;
    review: null | { improved: string[]; notYet: string[]; tactical: TacticalVerdict | null; strategy: StrategyVerdict | null; applied: boolean } }> }
export interface CycleOverview {
  version: string; rules: { lengths: number[]; defaultWeeks: number; blockWeeks: number; minDecisions: number; minReadings: number };
  current: null | (Cycle & { now: CycleNow; progress: MonthlyReview });
  proposal: Cycle | null; past: PastCycle[];
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/cycle${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error ?? "request_failed");
  return value as T;
}
export const fetchCycle = () => request<CycleOverview>("");
export const startCycle = (weeks: number, goal: string) => request<CycleOverview>("", { weeks, goal });
export const closeMonthlyReview = (apply: boolean, note: string) => request<CycleOverview>("/review", { apply, note });
export const endCycle = () => request<CycleOverview>("/end", {});
