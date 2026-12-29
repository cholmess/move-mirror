import type { LessonNow } from "./dailyClient";

export type Side = "white" | "black";
export type LessonResult = "win" | "draw";
export type LessonIdea = "opposition" | "key_square" | "stay_in_front" | "corner" | "approach" | "pawn" | "promote" | "take_pawn";
export interface LessonMistakeInfo { san: string; uci: string; reason: string; fen?: string; reply: { uci: string; san: string } | null; right: { uci: string; san: string } | null }
export interface OppositionMistakeInfo extends LessonMistakeInfo { right: { uci: string; san: string; idea: LessonIdea } | null }
export interface MaterialMistakeInfo extends LessonMistakeInfo { square?: string; piece?: string; right: { uci: string; san: string } }
/** What every exercise has, whatever the lesson (server/lessons/service.mjs). */
export interface LessonItem {
  id: string; help: "full" | "ask" | "none"; fen: string; startFen: string; turn: Side; orientation: Side; needsAnswer: boolean; canHint: boolean;
  lastMove: { from: string; to: string } | null; movesSan: string[]; finished: boolean; hint: number; hintsUsed: number;
  answer?: string | null; arrow?: { from: string; to: string } | null;
  // Only in practice, or in a finished test
  result?: "solved" | "failed" | "unchecked" | null; reason?: string | null; family?: string; mistakes?: number; mistake?: LessonMistakeInfo | null;
}
export interface OppositionItem extends LessonItem {
  strong: Side;
  // Only once the player has said win or draw
  target?: LessonResult; learner?: Side; ownMoves?: number; holdMoves?: number;
  keySquares?: string[]; idea?: LessonIdea | null; hintSquares?: string[]; why?: string; mistake?: OppositionMistakeInfo | null; startKeySquares?: string[];
}
export interface MaterialItem extends LessonItem {
  kind: "threat" | "take" | "leave"; idea: { from: string; to: string; san: string } | null; own: { gameId: string | null; moveNumber: number | null } | null;
  look?: string[]; counts?: { square: string; piece: string; attackers: number; guards: number }[];
  truth?: string; mistake?: MaterialMistakeInfo | null; best?: { uci: string; san: string }; playedBest?: boolean; playedSan?: string | null;
  whyFacts?: { key: string; square: string | null; piece: string | null; reason: "unguarded" | "cheaper" | "outnumbered" | null; idea: string | null; guarded?: boolean };
}
export interface LessonScore { solved: number; total: number }
export type IdeaScore = LessonScore & { id: string };
export interface LessonState extends LessonNow {
  rules: { testAfterDays: number; perIdea: number; passPerIdea: number; testTotal: number };
  /** Ideas shown at the starting point; whether nothing is left to practise; ideas with no new positions left to test. */
  known: string[]; canSkip: boolean; skipped: boolean; exhausted: string[];
  learnStep: number; startedAt: string | null; practisedAt: string | null;
  progress: { index: number; total: number; marks: Array<"solved" | "failed" | "unchecked" | "done" | null> } | null;
  item: LessonItem | null; baseline: (LessonScore & { ideas: IdeaScore[] }) | null; attempts: number;
  test: (LessonScore & { passed: boolean; finishedAt: string; days: number; ideas: (IdeaScore & { passed: boolean })[]; items: LessonItem[] }) | null;
}
export interface LessonTurn { lesson: LessonState; right?: boolean; mistake?: LessonMistakeInfo }

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? "request_failed");
  }
  return response.json();
}
const post = (id: string, action: string, body: unknown = {}) => fetch(`/api/lessons/${id}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchLesson = (id: string) => fetch(`/api/lessons/${id}`).then(r => json<LessonState>(r));
export const startLesson = (id: string) => post(id, "start").then(r => json<LessonState>(r));
export const saveLessonStep = (id: string, step: number) => post(id, "step", { step }).then(r => json<LessonState>(r));
export const skipLesson = (id: string) => post(id, "skip").then(r => json<LessonState>(r));
export const answerLesson = (id: string, item: string, value: string) => post(id, "answer", { item, value }).then(r => json<LessonTurn>(r));
export const moveLesson = (id: string, item: string, uci: string) => post(id, "move", { item, uci }).then(r => json<LessonTurn>(r));
export const hintLesson = (id: string, item: string) => post(id, "hint", { item }).then(r => json<LessonState>(r));
export const giveUpLesson = (id: string, item: string) => post(id, "give-up", { item }).then(r => json<LessonState>(r));
export const nextLessonItem = (id: string, item: string) => post(id, "next", { item }).then(r => json<LessonState>(r));
export const startLessonTest = (id: string) => post(id, "test").then(r => json<LessonState>(r));
