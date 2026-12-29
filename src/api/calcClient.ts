export type CalcEval = "winning" | "better" | "equal" | "worse" | "losing";
export type CalcVerdict = "best" | "good" | "dubious" | "bad" | "unknown";

export interface CalcRules { id: string; positionsPerSession: number; minutesPerPosition: number; weeklyTarget: number; maxLines: number; maxPlies: number }
export interface CalcWeek { week: string; done: number; target: number; today: boolean }
export interface CalcChecks {
  candidates: { ok: boolean; found: string[]; count: number };
  defence: { ok: boolean | null; replyUci: string | null; replySan: string | null; depth: number; seenSan?: string[]; equalSan?: string[] };
  evaluation: { ok: boolean | null; exact: boolean; main: number | null; optimistic: number[] };
  decision: { ok: boolean; verdict: CalcVerdict };
}
export interface CalcGrade {
  version: string; checks: CalcChecks; score: { ok: number; of: number };
  candidates: Array<{ uci: string; san: string; loss: number | null; verdict: CalcVerdict; lines: number[] }>;
  workingMoves: string[];
  evals: Array<{ line: number; given: CalcEval | null; engine: CalcEval | null; gap: number | null }>;
}
export interface CalcLine { text: string; san: string[]; uci: string[]; eval: CalcEval | null }
export interface CalcPosition {
  index: number; source: "own" | "puzzle"; fen: string; color: "white" | "black"; orientation: "white" | "black";
  gameId: string | null; moveNumber: number | null; patternId: string | null; rating: number | null;
  lastMove: { from: string; to: string } | null; openedAt: string | null; submittedAt: string | null;
  lines?: CalcLine[]; chosenUci?: string; chosenSan?: string | null; playedSan?: string | null; note?: string | null;
  result?: { grade: CalcGrade; engineTree: Array<{ san: string[]; verdict: CalcVerdict; eval: CalcEval | null }>; chosenLine: string[]; lineEnds: Array<CalcEval | null> };
  coach?: CalcCoach | null;
}
export interface CalcCoach { status: string; text: string | null; locale: string; explanationId?: string | null }
export interface CalcSession { id: string; startedAt: string; finishedAt: string | null; rules: CalcRules; evals: CalcEval[]; current: number | null; positions: CalcPosition[] }
export interface CalcOverview {
  rules: CalcRules; evals: CalcEval[]; engine: boolean; week: CalcWeek;
  active: { id: string; graded: number; total: number } | null;
  history: Array<{ id: string; at: string; finished: boolean; positions: number; graded: number; checks: { candidates: number; defence: number; evaluation: number; decision: number } }>;
}
export interface ParsedLine { san: string[]; uci: string[]; error: null | { index: number; token: string; reason: "illegal" | "empty" | "too_long" } }

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error ?? "calc_failed") as Error & { line?: number };
    if (Number.isInteger(body.line)) error.line = body.line;
    throw error;
  }
  return response.json();
}
const post = (url: string, body: unknown = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchCalc = () => fetch("/api/calc").then(r => json<CalcOverview>(r));
export const startCalc = () => post("/api/calc/session").then(r => json<CalcSession>(r));
export const fetchCalcSession = (id: string) => fetch(`/api/calc/session/${id}`).then(r => json<CalcSession>(r));
export const openCalcPosition = (id: string, index: number) => post(`/api/calc/session/${id}/${index}/open`).then(r => json<CalcSession>(r));
export const parseCalcLine = (id: string, index: number, text: string) => post(`/api/calc/session/${id}/${index}/parse`, { text }).then(r => json<ParsedLine>(r));
export const submitCalcTree = (id: string, index: number, body: { lines: Array<{ text: string; eval: CalcEval | null }>; chosenUci: string | null; note: string }) =>
  post(`/api/calc/session/${id}/${index}/submit`, body).then(r => json<CalcSession>(r));
export const finishCalc = (id: string) => post(`/api/calc/session/${id}/finish`).then(r => json<CalcSession>(r));
export const coachCalc = (id: string, index: number, locale: string) => post(`/api/calc/session/${id}/${index}/coach`, { locale }).then(r => json<{ coach: CalcCoach }>(r));
