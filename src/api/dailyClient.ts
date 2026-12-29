import type { CycleNow } from "./cycleClient";
export interface ExplainFacts {
  side: "white" | "black"; candidateSan: string | null;
  punish: null | { san: string[]; firstSan: string | null; firstIsCheck: boolean; firstIsMate: boolean; firstCaptures: string | null;
    firstCaptureSquare: string | null; materialSwing: number; endsInMate: boolean; attackedAfter: Array<{ piece: string; square: string }> };
  best: null | { san: string[]; firstSan: string | null; materialSwing: number; endsInMate: boolean };
}
/** Why board answers are right: the piece on each accepted square and how many squares it can move to. */
export interface PlanAnswerWhy { accepted: Array<{ square: string; piece?: string; moves?: number; undeveloped?: boolean }>; given: { piece: string; moves: number } | null }
export interface LessonMove { san: string; line: string[]; targets: Array<{ piece: string; square: string; defended: boolean; by: { piece: string; square: string } }>; delta: number | null }
/** Checked lesson after a plan card (no AI): why the engine's move, what the move made does, one idea to remember. */
export interface PlanLesson { best: (LessonMove & { mate: boolean }) | null; played: LessonMove | null; idea: "mate" | "double-attack" | "win-material" | "tempo" | "compare" | null }
export interface PlanAssessment { planMatchesEngine: boolean; alternativeValid: boolean; consideredOpponent: boolean }
export interface ExplainResult { facts: ExplainFacts | null; planFacts?: unknown; lesson?: PlanLesson; llm: { status: string; text: string | null; model?: string; explanationId?: string; assessment?: PlanAssessment | null } }

/** Pilot feedback on one shown explanation ("helped" / "didn't help" + an optional one-line comment). */
export async function sendExplanationFeedback(explanationId: string, helpful: boolean, comment: string) {
  const response = await fetch("/api/feedback/explanation", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ explanationId, helpful, comment: comment.trim() || undefined }),
  });
  if (!response.ok) throw new Error("feedback_failed");
}
/** Pilot "report a problem": free text plus the page it was sent from. */
export async function sendProblemReport(text: string, page: string) {
  const response = await fetch("/api/feedback/problem", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: text.trim(), page }),
  });
  if (!response.ok) throw new Error("report_failed");
}
export interface DrillFeedback {
  correct: boolean; revealed: boolean; alternative?: boolean; unverified?: boolean; grade: "again" | "hard" | "good" | "easy" | null;
  elapsedMs?: number; limitMs?: number; nextDue?: string; intervalDays?: number; solutionSan: string[]; startFen: string; playedSan: string | null;
  plan?: { decisionCorrect: boolean; reasoningCorrect: boolean | null; confidence: number | null;
    results: Array<{ id: PlanQuestionId; given: string | null; accepted: string[]; correct: boolean; why?: PlanAnswerWhy }> };
}
export type PlanQuestionId = "worst-piece" | "weak-square" | "king-safe" | "king-target" | "undeveloped" | "opponent-idea" | "plan" | "confidence";
export interface PlanQuestion { id: PlanQuestionId; kind: "square" | "choice" | "text"; options: string[] | null; accepted?: string[] }
export interface DrillPlan { questions: PlanQuestion[]; answered: boolean; answers: null | { answers: Record<string, string>; confidence: number | null; at: string } }
export interface DrillItem {
  index: number; cardId: string; kind: "refutation" | "find-move" | "find-plan"; source: "own" | "puzzle"; patternId: string | null; openingId?: string | null; contextId?: string | null; strategyTheme?: string | null; themes: string[];
  rating: number | null; gameId: string | null; moveNumber: number | null; puzzleId: string | null; fen: string;
  orientation: "white" | "black"; solverColor: "white" | "black"; candidateSan: string | null; lastMove: { from: string; to: string } | null;
  step: number; steps: number; limitMs: number; servedAt: string; status: "active" | "correct" | "failed"; feedback: DrillFeedback | null; review: boolean; reviews: number;
  plan?: DrillPlan | null;
}
export interface DailySession {
  id: string; kind?: "daily" | "first"; date: string; startedAt: string; finishedAt: string | null; minutes: number; total: number; index: number; lesson?: { id: string } | null;
  answered: number; correct: number; unverified?: number; elapsedMs: number; overTime: boolean; stats: { due: number; newOwn: number; newOpening?: number; newContext?: number; newPuzzles: number };
  current: DrillItem | null;
}
export interface DailyOverview {
  date: string; streak: number; dueCards: number; totalCards: number; bank: { available: boolean; count: number; source: string | null };
  explain: string; session: DailySession | null; finishedToday: boolean; first?: { sessionId: string } | null; pendingReviews: number; analysis: { status: string; completedGames: number; totalGames: number }; lastSyncAt?: string | null; autoSync?: boolean;
  calc?: { week: string; done: number; target: number; today: boolean } | null;
  format?: { band: FormatBand; level: number | null; calcFirst: boolean; minutes: number } | null;
  games?: { analyzed: number; needed: number; online: boolean };
  lessons?: LessonNow[];
  lessonToday?: (LessonPart & { cardMinutes: number }) | null;
  cycle?: CycleNow | null;
}
export type FormatBand = "base" | "club" | "advanced" | "expert";
/** The mix of the week for the player's level (shared/coach/format.js). */
export interface TrainingFormat {
  version: string; band: FormatBand; level: number | null; levelSource: "typed" | "games" | null;
  daily: { size: number; quickCards: number; maxNewOwn: number; maxNewPuzzles: number; maxNewStrategy: number; endgameShare: number; minutes: number };
  limitMs: Record<string, number>; calcPerWeek: number; calcFirst: boolean;
  week: { quick: number; plans: number; calc: number; total: number; days: number; calcSessionMinutes: number };
  shares: { quick: number; plans: number; calc: number };
}
export interface WeekRow {
  week: string; games: number; decisions: number; pieceLoss: number; errors: number; pieceLossPer100: number | null; errorsPer100: number | null;
  ratingEnd: number | null; byControl: Record<string, { games: number; decisions: number; pieceLossPer100: number | null }>;
  answers: number; accuracy: number | null; trainingMinutes: number; trainingDays: number; reports: Record<string, number>;
}
export interface Weekly { weeks: WeekRow[]; streak: number; goalPieceLossPer100: number }
export interface ReviewGameRow {
  id: string; startedAt: string; rating: number | null; opponent: string | null; opponentRating: number | null; color: "white" | "black";
  outcome: "win" | "loss" | "draw"; control: string; analysed: boolean; moments: number; reviewed: boolean; started: boolean;
  annotation?: "draft" | "submitted" | null;
}
export interface LessonNow { id: string; phase: "start" | "baseline" | "learn" | "practice" | "waiting" | "test" | "passed"; testDueAt: string | null; testReady: boolean; passedAt: string | null;
  ideas: { id: string; passedAt: string | null }[]; minutesLeft: number; workedToday: number; doneToday: boolean }
/** Today's part of a lesson (shared/lessons/plan.js). */
export interface LessonPart { id: string; kind: "test" | "continue" | "new"; reason: "test" | "continue" | "pieces" | "basics" | "endgames"; count?: number; minutes: number; started: boolean; done: boolean }
export interface ThoughtRead { mentionsOpponent: boolean; sawReply: boolean | null; candidates: string[]; words: number }
export interface CoachAssessment { consideredOpponent: boolean; sawPunishingReply: boolean; candidatesNamed: number; hadPlan: boolean }
export interface CoachFeedback { status: string; text: string | null; assessment: CoachAssessment | null; locale: string; explanationId?: string | null }
export interface ReviewMoment {
  index: number; fen: string; moveNumber: number; color: "white" | "black"; patternId: string; answered: boolean;
  answer: null | { cause: string; trySan: string | null; tryStatus: string | null; facts: ExplainFacts;
    thought: string | null; thoughtSource: "text" | "voice" | null; thoughtRead: ThoughtRead | null; coach: CoachFeedback | null };
}
export interface ThinkingStats { analyses: number; voice: number; consideredOpponentPct: number | null; sawReplyPct: number | null; avgCandidates: number | null }
export interface RateWindow { games: number; decisions: number; errors: number; per100: number | null }
export interface WeeklyPlan {
  version: string; week: string;
  focus: null | { patternId: string; setAt: string; why: { errors: number; decisions: number; per100: number | null } };
  progress: null | { recent: RateWindow; baseline: RateWindow; verdict: "better" | "same" | "worse" | "not_enough";
    history: Array<{ week: string; decisions: number; errors: number; per100: number | null }> };
  commitments: { trainingDays: { done: number; target: number }; focusDrills: { done: number; correct: number };
    reviews: { done: number; total: number }; analyses: { done: number; target: number }; strategyDrills?: { done: number; correct: number; readings?: number; readingsCorrect?: number };
    calculation?: { done: number; target: number } };
  strategy?: { themeId: string; errors: number; per100: number | null; practicePositions: number } | null;
  thinking: { week: ThinkingStats; before: ThinkingStats };
  rules: { recentDays: number; baselineDays: number; minRecentDecisions: number; minBaselineDecisions: number };
  drills: { total: number; due: number; fresh: number }; exampleGameId: string | null;
  format?: TrainingFormat;
  cycle?: CycleNow | null;
  lessons?: { today: LessonPart | null; all: LessonNow[] };
  brain?: { version: string; focusSource: "curriculum" | "recent_errors" | null; support: string | null; maintenance: string | null;
    tactical: null | { action: string; reasonKey: string; hypothesis: null | { category: string; statement: string; status: string; confidence: string } };
    strategy: null | { themeId: string; status: "candidate" | "tentative" | "supported" | "contradicted";
      evidence: { gameErrors: number; answers: number; movesCorrect: number; readings: number; readingsCorrect: number } } };
}
export interface GameReview { game: ReviewGameRow; analysed: boolean; completedAt: string | null; moments: ReviewMoment[] }
export interface MoveResult { status: "continue" | "correct" | "failed" | "unverified"; replySan?: string | null; item: DrillItem }

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/daily${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "request_failed");
  return data as T;
}

export const fetchDailyOverview = () => request<DailyOverview>("");
export const fetchWeekly = () => request<Weekly>("/weekly");
export const syncRecentGames = () => request<{ jobs: Array<{ source: string; username: string; status: string }> }>("/sync", {});
export interface FirstFinding {
  version: string; status: "ok" | "not_enough" | "no_pattern"; analyzedGames: number; decisions: number; rules: { minGames: number };
  job?: { status: string } | null; first: null | { sessionId: string; patternId: string; startedAt: string };
  pattern: { id: string; errors: number; games: number; opportunities: number | null; ratePer100: number | null; shareOfMistakes: number | null; fromCurriculum: boolean };
  hypothesis: { category: "reply_search" | "consequence_evaluation" | "insufficient_evidence"; status: "tentative"; evidence: { withReply: number; direct: number; elsewhere: number } };
  positions: Array<{ gameId: string; moveNumber: number | null; fen: string }>;
}
export const fetchFirstFinding = () => request<FirstFinding>("/first");
export const startFirstSession = () => request<DailySession>("/first/session", {});
export const startDailySession = () => request<DailySession>("/session", {});
export const fetchDailySession = (id: string) => request<DailySession>(`/session/${id}`);
export const submitDrillMove = (id: string, moveUci: string) => request<MoveResult>(`/session/${id}/move`, { moveUci });
export const submitDrillPlan = (id: string, answers: Record<string, string>) => request<{ status: string; item: DrillItem }>(`/session/${id}/plan`, { answers });
export const revealDrill = (id: string) => request<MoveResult>(`/session/${id}/reveal`, {});
export const nextDrill = (id: string) => request<DailySession>(`/session/${id}/next`, {});
export const finishDailySession = (id: string) => request<DailySession>(`/session/${id}/finish`, {});
export const explainDrill = (id: string, index: number, locale: string) => request<ExplainResult>(`/session/${id}/explain`, { index, locale });
export const fetchReviewGames = () => request<{ games: ReviewGameRow[] }>("/reviews");
export const fetchGameReview = (gameId: string) => request<GameReview>(`/reviews/${gameId}`);
export const answerReviewMoment = (gameId: string, index: number, body: { tryUci: string | null; cause: string; thought?: string | null; thoughtSource?: "text" | "voice" }) => request<GameReview>(`/reviews/${gameId}/${index}`, body);
export const coachReviewMoment = (gameId: string, index: number, locale: string) => request<{ read: ThoughtRead; coach: CoachFeedback }>(`/reviews/${gameId}/${index}/coach`, { locale });
export const fetchWeeklyPlan = () => request<WeeklyPlan>("/plan");
export const explainReviewMoment = (gameId: string, index: number, locale: string) => request<ExplainResult>(`/reviews/${gameId}/${index}/explain`, { locale });
