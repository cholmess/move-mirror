export type ExamKind = "tactic" | "endgame" | "defense";
export type ExamResult = "passed" | "failed" | null;

export interface ExamRules { id: string; levels: number[]; tactics: number; tacticFailsAllowed: number; cooldownDays: number }
export interface ExamLevel { level: number; ownMoves: number; defenseMoves: number; tactics: number; status: "passed" | "failed" | "none"; passedAt: string | null; attempts: number; cooldownUntil: string | null }
export interface ExamSummary { id: string; level: number; outcome: "passed" | "failed" | null; startedAt: string; finishedAt: string | null; tactics: { solved: number; total: number }; endgame: ExamResult; defense: ExamResult }
export interface ExamOverview {
  rules: ExamRules; engine: boolean; bank: boolean; level: number | null; graduated: number | null; recommended: number | null;
  levels: ExamLevel[]; active: { id: string; level: number; done: number; total: number } | null; history: ExamSummary[];
}
export interface ExamItem {
  index: number; kind: ExamKind; rating: number; servedAt: string | null; result: ExamResult; reason: string | null;
  fen: string; orientation: "white" | "black"; solverColor: "white" | "black"; lastMove: { from: string; to: string } | null;
  // Puzzles
  ownMoves?: number; step?: number; limitMs?: number; startFen?: string; solutionSan?: string[]; playedSan?: string | null; themes?: string[]; puzzleId?: string;
  // Defence
  target?: number; movesDone?: number; movesSan?: string[]; turn?: "white" | "black"; startEval?: number; floor?: number; evals?: number[];
  heldBySan?: string | null; refutationSan?: string[];
}
export interface ExamSession {
  id: string; level: number; relaxed: boolean; startedAt: string; finishedAt: string | null; outcome: "passed" | "failed" | null;
  current: number | null; items: ExamItem[]; tacticFails: number;
  spec: { level: number; ownMoves: number; tactics: number; tacticFailsAllowed: number; defense: { moves: number; margin: number } };
}
export interface ExamMoveResult { status: "continue" | "passed" | "failed" | "unverified"; replySan?: string | null; exam: ExamSession }

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? "request_failed");
  }
  return response.json();
}
const post = (url: string, body: unknown = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchExam = () => fetch("/api/exam").then(r => json<ExamOverview>(r));
export const startExam = (level: number) => post("/api/exam/session", { level }).then(r => json<ExamSession>(r));
export const fetchExamSession = (id: string) => fetch(`/api/exam/session/${id}`).then(r => json<ExamSession>(r));
export const openExamItem = (id: string) => post(`/api/exam/session/${id}/open`).then(r => json<ExamSession>(r));
export const moveExam = (id: string, uci: string) => post(`/api/exam/session/${id}/move`, { uci }).then(r => json<ExamMoveResult>(r));
export const giveUpExamItem = (id: string) => post(`/api/exam/session/${id}/give-up`).then(r => json<ExamSession>(r));
export const abandonExam = (id: string) => post(`/api/exam/session/${id}/abandon`).then(r => json<ExamSession>(r));
