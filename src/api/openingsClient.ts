export type OpeningColor = "white" | "black";
export interface OpeningRecommendation { id: string; basis: "repertoire" | "default"; related: string | null; line: string[] | null }
export interface OpeningGap {
  color: OpeningColor; level: "first" | "family"; id: string; n: number; bad: number; badRate: number; colorBadRate: number;
  medianEvalCp: number | null; scorePct: number | null;
  children: Array<{ id: string; n: number; bad: number; badRate: number; medianEvalCp: number | null }>;
  recommendation: OpeningRecommendation;
  examples: Array<{ gameId: string; evalCp: number; playedAt: string | null; url: string | null; outcome: "win" | "draw" | "loss" }>;
  practicePositions: number;
}
export interface OpeningGroup {
  color: OpeningColor; level: "first" | "family"; id: string; n: number; bad: number; badRate: number;
  medianEvalCp: number | null; scorePct: number | null; isGap: boolean; parentKey: string | null;
}
export interface OpeningsSummary {
  version: string;
  rules: { minGames: number; minBad: number; badEvalCp: number; minRate: number; minExcess: number; decisionIndex: number };
  job: { status: string; completed: number; total: number; error: string | null };
  eligibleGames: number | null; evaluatedGames: number;
  byColor: Record<OpeningColor, { n: number; bad: number; badRate: number; medianEvalCp: number | null; scorePct: number | null }>;
  gaps: OpeningGap[]; groups: OpeningGroup[];
}

export async function fetchOpenings(): Promise<OpeningsSummary> {
  const response = await fetch("/api/openings");
  if (!response.ok) throw new Error("connection");
  return response.json();
}

/** Lichess analysis board with the line already played, for studying a recommendation. */
export function lichessLineUrl(line: string[]): string {
  const pgn = line.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}.${san}` : san)).join("_");
  return `https://lichess.org/analysis/pgn/${encodeURIComponent(pgn).replace(/%5F/g, "_")}`;
}

/** "1.d4 d5 2.c4 c6" */
export function formatLine(line: string[]): string {
  return line.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}.${san}` : san)).join(" ");
}
