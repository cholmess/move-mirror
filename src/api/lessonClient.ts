import type { LessonNow } from "./dailyClient";

export type Side = "white" | "black";
export type LessonResult = "win" | "draw";
export type LessonIdea = "opposition" | "key_square" | "stay_in_front" | "corner" | "approach" | "pawn" | "promote" | "take_pawn";
export interface LessonMistake {
  san: string; uci: string; reason: string; fen?: string;
  reply: { uci: string; san: string } | null; right: { uci: string; san: string; idea: LessonIdea } | null;
}
export interface LessonItem {
  id: string; help: "full" | "ask" | "none"; strong: Side; fen: string; startFen: string; turn: Side; orientation: Side; needsAnswer: boolean;
  lastMove: { from: string; to: string } | null; movesSan: string[]; finished: boolean; hint: number; hintsUsed: number;
  // Only once the player has said win or draw
  target?: LessonResult; learner?: Side; answer?: LessonResult | null; ownMoves?: number; holdMoves?: number;
  keySquares?: string[]; idea?: LessonIdea | null; hintSquares?: string[]; arrow?: { from: string; to: string } | null;
  // Only in practice, or in a finished test
  result?: "solved" | "failed" | null; reason?: string | null; why?: string; mistakes?: number; mistake?: LessonMistake | null; startKeySquares?: string[];
}
export interface LessonScore { solved: number; total: number }
export interface LessonState extends LessonNow {
  rules: { id: string; testAfterDays: number; testPass: number; holdMoves: number; maxHint: number };
  learnStep: number; startedAt: string | null; practisedAt: string | null;
  progress: { index: number; total: number; marks: Array<"solved" | "failed" | "done" | null> } | null;
  item: LessonItem | null; baseline: LessonScore | null; attempts: number;
  test: (LessonScore & { passed: boolean; finishedAt: string; days: number; items: LessonItem[] }) | null;
}
export interface LessonTurn { lesson: LessonState; right?: boolean; mistake?: LessonMistake }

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
export const answerLesson = (id: string, item: string, value: LessonResult) => post(id, "answer", { item, value }).then(r => json<LessonTurn>(r));
export const moveLesson = (id: string, item: string, uci: string) => post(id, "move", { item, uci }).then(r => json<LessonTurn>(r));
export const hintLesson = (id: string, item: string) => post(id, "hint", { item }).then(r => json<LessonState>(r));
export const giveUpLesson = (id: string, item: string) => post(id, "give-up", { item }).then(r => json<LessonState>(r));
export const nextLessonItem = (id: string, item: string) => post(id, "next", { item }).then(r => json<LessonState>(r));
export const startLessonTest = (id: string) => post(id, "test").then(r => json<LessonState>(r));
