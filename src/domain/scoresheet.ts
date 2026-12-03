/** Scoresheet layout and over-the-board time controls for the board notebook. */

export type ScoresheetCell = { san: string; ply: number } | null;
export type ScoresheetRow = { number: number; white: ScoresheetCell; black: ScoresheetCell };

/** Pairs SAN moves into numbered rows, honouring the side to move and move number of the starting FEN. */
export function scoresheetRows(startingFen: string, sanMoves: string[]): ScoresheetRow[] {
  const fields = startingFen.trim().split(/\s+/);
  const blackFirst = fields[1] === "b";
  const firstNumber = Math.max(1, Number.parseInt(fields[5] ?? "1", 10) || 1);
  const rows: ScoresheetRow[] = [];
  let ply = 0;
  if (blackFirst && sanMoves.length) {
    rows.push({ number: firstNumber, white: null, black: { san: sanMoves[0], ply: 1 } });
    ply = 1;
  }
  for (; ply < sanMoves.length; ply += 2) {
    rows.push({
      number: firstNumber + rows.length,
      white: { san: sanMoves[ply], ply: ply + 1 },
      black: ply + 1 < sanMoves.length ? { san: sanMoves[ply + 1], ply: ply + 2 } : null,
    });
  }
  return rows;
}

/** Piece letters players write on a paper scoresheet, per language (K, Q, R, B, N in English). */
const PIECE_LETTERS: Record<string, Record<string, string>> = {
  es: { K: "R", Q: "D", R: "T", B: "A", N: "C" },
  de: { K: "K", Q: "D", R: "T", B: "L", N: "S" },
};

/** Shows a SAN move with the piece letters of `locale`. Only the display changes; the PGN keeps English SAN. */
export function localizeSan(san: string, locale: string): string {
  const letters = PIECE_LETTERS[locale.slice(0, 2)];
  if (!letters) return san;
  return san.replace(/^[KQRBN]/, (piece) => letters[piece]).replace(/=([QRBN])/, (_, piece: string) => `=${letters[piece]}`);
}

export function localizeScoresheetRows(rows: ScoresheetRow[], locale: string): ScoresheetRow[] {
  const cell = (value: ScoresheetCell): ScoresheetCell => (value ? { ...value, san: localizeSan(value.san, locale) } : null);
  return rows.map((row) => ({ ...row, white: cell(row.white), black: cell(row.black) }));
}

/** Presets shown in minutes (as players say them); the value is the PGN TimeControl in seconds. */
export const TIME_CONTROL_PRESETS = [
  { label: "90+30", value: "5400+30" },
  { label: "90+0", value: "5400+0" },
  { label: "60+30", value: "3600+30" },
  { label: "60+0", value: "3600+0" },
  { label: "45+15", value: "2700+15" },
  { label: "30+0", value: "1800+0" },
  { label: "25+10", value: "1500+10" },
  { label: "15+10", value: "900+10" },
  { label: "10+5", value: "600+5" },
  { label: "10+0", value: "600+0" },
  { label: "5+3", value: "300+3" },
  { label: "3+2", value: "180+2" },
] as const;

/** "75+30" (minutes + increment seconds) → "4500+30"; anything else → null. */
export function minutesToPgnTimeControl(text: string): string | null {
  const match = text.trim().match(/^(\d{1,3})(?:\s*\+\s*(\d{1,3}))?$/);
  if (!match) return null;
  const minutes = Number(match[1]);
  if (!minutes) return null;
  return `${minutes * 60}+${Number(match[2] ?? 0)}`;
}

/** "5400+30" → "90+30" for display; null when the value is not a whole-minute PGN control. */
export function pgnTimeControlToMinutes(value: string): string | null {
  const match = value.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match || Number(match[1]) % 60) return null;
  return `${Number(match[1]) / 60}+${Number(match[2] ?? 0)}`;
}
