export type ContextDimension = "phase" | "clock" | "speed" | "center" | "kings" | "color";
export interface ContextRow {
  id: string; dimension: ContextDimension; decisions: number; games: number; errors: number; rate: number;
  ratio: number | null; errorShare: number; lowSample: boolean; isWeak: boolean; excessErrors: number;
}
export interface ContextExample {
  gameId: string; moveNumber: number; ply: number; lossCp: number | null; missedMate: boolean; playedUci: string;
  referenceSan: string | null; playedAt: string | null;
}
export interface WeakContext extends ContextRow { examples: ContextExample[]; practicePositions: number }
export interface ContextsSummary {
  version: string;
  rules: { lossCp: number; minDecisions: number; minGames: number; minErrors: number; minRatio: number; minExcess: number;
    openingMaxMove: number; lowClockSec: number; midClockSec: number; fastMoveSec: number };
  games: number; gamesWithClock: number; decisions: number; errors: number; baseRate: number;
  dimensions: Array<{ id: ContextDimension; decisions: number; contexts: ContextRow[] }>;
  weak: WeakContext[];
}

export async function fetchContexts(): Promise<ContextsSummary> {
  const response = await fetch("/api/contexts");
  if (!response.ok) throw new Error("connection");
  return response.json();
}
