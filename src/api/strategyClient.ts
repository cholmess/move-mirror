export type StrategyThemeId = "development" | "king-safety" | "pawn-structure" | "piece-activity" | "endgame-king" | "plan";
export interface PawnFacts { isolated: string[]; doubled: number; holes: string[]; total: number }
export interface StrategyExample {
  gameId: string; ply: number; moveNumber: number; fen: string; lossCp: number; color: "white" | "black";
  playedSan: string; bestLine: string[];
  facts: { pawns: { played: PawnFacts; best: PawnFacts }; mobility: { played: number | null; best: number | null };
    shelter: { played: number | null; best: number | null }; newIsolated: string[]; newHoles: string[] };
}
export interface StrategyTheme { id: StrategyThemeId; errors: number; games: number; per100: number | null; examples: StrategyExample[]; practicePositions: number }
export interface StrategySummary {
  version: string; games: number; quietDecisions: number; strategicErrors: number; per100: number | null; enough: boolean;
  focus: StrategyThemeId | null; themes: StrategyTheme[];
  rules: { minLossCp: number; maxLossCp: number; minThemeErrors: number; minQuietDecisions: number };
}
export interface StrategyExplain { facts: unknown; llm: { status: string; text: string | null; explanationId?: string } }

export async function fetchStrategy(): Promise<StrategySummary> {
  const response = await fetch("/api/strategy");
  if (!response.ok) throw new Error("strategy_failed");
  return response.json();
}
export async function explainStrategyExample(gameId: string, ply: number, locale: string): Promise<StrategyExplain> {
  const response = await fetch(`/api/strategy/explain/${gameId}/${ply}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) });
  if (!response.ok) throw new Error("explain_failed");
  return response.json();
}
