export type AnnotEval = "winning" | "better" | "equal" | "worse" | "losing";
export type AnnotSymbol = "!!" | "!" | "!?" | "?!" | "?" | "??";
export type MoveQuality = "good" | "inaccuracy" | "mistake" | "blunder";

export interface AnnotRules { id: string; minMarks: number; maxMarks: number; recommended: [number, number]; maxCritical: number }
export interface AnnotPly { ply: number; moveNumber: number; color: "white" | "black"; san: string; uci: string; fen: string }
export interface AnnotMark {
  ply: number; symbol: AnnotSymbol | null; eval: AnnotEval | null; thought: string | null; source?: "text" | "voice";
  alternative?: { text: string; san: string; uci: string } | null;
}
export interface GradedMark {
  ply: number; moveNumber: number; color: "white" | "black"; mine: boolean; san: string;
  symbol: AnnotSymbol | null; quality: MoveQuality | null; loss: number | null; symbolOk: boolean | null;
  eval: AnnotEval | null; engineEval: AnnotEval | null; evaluation: { ok: boolean | null; gap: number | null; direction: "optimistic" | "pessimistic" | null };
  alternative: { san: string; loss: number | null; quality: MoveQuality | null; ok: boolean | null; better: boolean | null; sameAsPlayed: boolean } | null;
  bestLine: string[]; bestIsPlayed: boolean; critical: boolean;
}
export interface CriticalMoment { ply: number; moveNumber: number | null; played: string | null; patternId: string; loss: number | null; bestLine: string[]; refutation: string[]; markedAt: number[]; fixed: boolean }
export interface AnnotResult {
  version: string; marks: GradedMark[];
  critical: { total: number; found: CriticalMoment[]; missed: CriticalMoment[] };
  checks: { critical: { ok: number; of: number }; symbols: { ok: number; of: number }; evaluation: { ok: number; of: number; optimistic: number; pessimistic: number }; alternatives: { ok: number; of: number } };
  habit: string; toReview: number[]; queued: number;
}
export interface AnnotCoach { status: string; text: string | null; locale: string; explanationId?: string | null }
export interface AnnotGameMeta { id: string; startedAt: string; rating: number | null; opponent: string | null; color: "white" | "black"; outcome: "win" | "loss" | "draw"; control: string; plies: number }
export interface Annotation {
  gameId: string; game: AnnotGameMeta | null; playerColor: "white" | "black"; rules: AnnotRules; symbols: AnnotSymbol[]; evals: AnnotEval[];
  engine: boolean; analysed: boolean; plies: AnnotPly[]; startFen: string;
  marks: AnnotMark[]; summary: string | null; savedAt: string | null; submittedAt: string | null;
  result?: AnnotResult; coach?: AnnotCoach | null;
}
export interface AnnotList { rules: AnnotRules; engine: boolean; games: Array<AnnotGameMeta & { analysed: boolean; marks: number; submitted: boolean }> }
export interface AnnotDraftMark { ply: number; symbol: AnnotSymbol | null; eval: AnnotEval | null; thought: string; source: "text" | "voice"; alternativeText: string }

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error ?? "request_failed") as Error & { ply?: number };
    if (Number.isInteger(body.ply)) error.ply = body.ply;
    throw error;
  }
  return response.json();
}
const post = (url: string, body: unknown = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const path = (id: string) => `/api/annotate/${encodeURIComponent(id)}`;

export const fetchAnnotList = () => fetch("/api/annotate").then(r => json<AnnotList>(r));
export const fetchAnnotation = (id: string) => fetch(path(id)).then(r => json<Annotation>(r));
export const saveAnnotation = (id: string, body: { marks: AnnotDraftMark[]; summary: string }) => post(`${path(id)}/save`, body).then(r => json<Annotation>(r));
export const parseAlternative = (id: string, ply: number, text: string) => post(`${path(id)}/parse`, { ply, text }).then(r => json<{ san: string | null; uci: string | null; error: null | { reason: string } }>(r));
export const submitAnnotation = (id: string, body: { marks: AnnotDraftMark[]; summary: string }) => post(`${path(id)}/submit`, body).then(r => json<Annotation>(r));
export const coachAnnotation = (id: string, locale: string) => post(`${path(id)}/coach`, { locale }).then(r => json<{ coach: AnnotCoach }>(r));
