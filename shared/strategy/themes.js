/**
 * Strategic play: the quiet moves where you drifted. A decision counts as strategic when nothing tactical happened
 * (no capture, check or mate in your move, the engine's move or the opponent's reply, no tactical pattern) and the
 * engine still prefers another move by a moderate margin. Each one gets one theme from board facts computed with
 * chess.js on the position after your move and after the engine's move:
 *   development · king-safety · pawn-structure · piece-activity · endgame-king · plan (none of the above).
 * Themes describe what differs on the board; they never claim why you chose the move.
 */
import { Chess } from "chess.js";

export const STRATEGY_RULES = {
  id: "strategy-themes-v1",
  minLossCp: 60, maxLossCp: 300, minPly: 8,
  openingMaxMove: 12, mobilityGap: 4,
  minThemeErrors: 3, minQuietDecisions: 60,
  maxExamples: 6, maxPracticePerTheme: 10,
};
export const STRATEGY_THEMES = ["development", "king-safety", "pawn-structure", "piece-activity", "endgame-king", "plan"];
const TACTICAL = new Set(["piece-loss", "missed-capture", "missed-mate", "forcing-reply"]);
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function play(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}
const isForcing = (m) => Boolean(m && (m.captured || m.san.includes("+") || m.san.includes("#") || m.promotion));

/**
 * Pawn weaknesses of one colour: isolated pawns, doubled pawns (extra ones), and holes, i.e. squares on your
 * third and fourth ranks that none of your pawns can ever defend again (no own pawn behind on a neighbouring file).
 */
export function pawnWeaknesses(chess, color) {
  const files = new Map(); const ranks = Array.from({ length: 8 }, () => []);
  for (const row of chess.board()) for (const p of row) if (p?.type === "p" && p.color === color) {
    const f = p.square.charCodeAt(0) - 97; files.set(f, [...(files.get(f) ?? []), p.square]);
    ranks[f].push(color === "w" ? Number(p.square[1]) : 9 - Number(p.square[1]));
  }
  const isolated = []; let doubled = 0;
  for (const [f, squares] of files) {
    if (!files.has(f - 1) && !files.has(f + 1)) isolated.push(...squares);
    doubled += squares.length - 1;
  }
  const holes = [];
  for (let f = 0; f < 8; f++) for (const rel of [3, 4]) {
    const guarded = [f - 1, f + 1].some((n) => n >= 0 && n < 8 && ranks[n].some((r) => r < rel));
    if (!guarded) holes.push(String.fromCharCode(97 + f) + (color === "w" ? rel : 9 - rel));
  }
  return { isolated: isolated.sort(), doubled, holes, total: isolated.length + doubled + holes.length };
}

/** Legal moves for `color` in this position, as if it were their turn (piece activity). */
export function mobility(chess, color) {
  const parts = chess.fen().split(" ");
  parts[1] = color; parts[3] = "-";
  try { return new Chess(parts.join(" ")).moves().filter((m) => !/^[a-h]/.test(m)).length; } catch { return null; }
}

/** Own pawns on the king's file and the two next to it, within two ranks in front of a castled-side king. */
export function kingShelter(chess, color) {
  const king = chess.board().flat().find((p) => p?.type === "k" && p.color === color);
  if (!king) return null;
  const file = king.square.charCodeAt(0) - 97; const rank = Number(king.square[1]);
  const home = color === "w" ? 1 : 8;
  if (Math.abs(rank - home) > 1 || (file > 2 && file < 5)) return null; // king not tucked on a wing
  const dir = color === "w" ? 1 : -1; let count = 0;
  for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1); f++) for (let d = 1; d <= 2; d++) {
    const sq = String.fromCharCode(97 + f) + (rank + d * dir);
    const p = chess.get(sq); if (p?.type === "p" && p.color === color) { count++; break; }
  }
  return count;
}

function material(chess) { let m = 0; for (const row of chess.board()) for (const p of row) if (p && p.type !== "k") m += VALUE[p.type]; return m; }
const centreDistance = (sq) => Math.max(Math.abs(sq.charCodeAt(0) - 100.5), Math.abs(Number(sq[1]) - 4.5));
const HOME_MINORS = { w: ["b1", "g1", "c1", "f1"], b: ["b8", "g8", "c8", "f8"] };

/** Theme and checked facts for one decision row, or null when the decision is not a strategic one. */
export function classifyStrategic(row, rules = STRATEGY_RULES) {
  if (!row?.fen || !row.moveUci || !row.referenceUci || row.referenceUci === row.moveUci) return null;
  if (!Number.isFinite(row.loss) || row.loss < rules.minLossCp || row.loss >= rules.maxLossCp) return null;
  if (row.unclear) return null; // decided position or unconfirmed verdict (shared/evaluation/clarity.js)
  if (row.patternId && TACTICAL.has(row.patternId)) return null;
  if ((row.ply ?? 99) < rules.minPly) return null;
  let start; try { start = new Chess(row.fen); } catch { return null; }
  if (start.inCheck()) return null;
  const color = start.turn();
  const afterPlayed = new Chess(row.fen); const played = play(afterPlayed, row.moveUci);
  const afterBest = new Chess(row.fen); const best = play(afterBest, row.referenceUci);
  if (!played || !best || isForcing(played) || isForcing(best)) return null;
  if (row.replyUci) { const r = play(new Chess(afterPlayed.fen()), row.replyUci); if (!r || r.captured && VALUE[r.captured] >= 3 || r?.san.includes("#")) return null; }

  const facts = {
    playedSan: played.san, bestSan: best.san,
    pawns: { played: pawnWeaknesses(afterPlayed, color), best: pawnWeaknesses(afterBest, color) },
    mobility: { played: mobility(afterPlayed, color), best: mobility(afterBest, color) },
    shelter: { played: kingShelter(afterPlayed, color), best: kingShelter(afterBest, color) },
  };
  const moveNumber = row.moveNumber ?? Math.floor((row.ply ?? 0) / 2) + 1;
  const developing = (m) => m.flags.includes("k") || m.flags.includes("q") || (["n", "b"].includes(m.piece) && HOME_MINORS[color].includes(m.from));
  let theme = "plan";
  if (moveNumber <= rules.openingMaxMove && developing(best) && !developing(played)) theme = "development";
  else if ((best.flags.includes("k") || best.flags.includes("q")) && !(played.flags.includes("k") || played.flags.includes("q"))) theme = "king-safety";
  else if (played.piece === "p" && (color === "w" ? Number(played.from[1]) : 9 - Number(played.from[1])) <= 3 && facts.shelter.played !== null && facts.shelter.best !== null && facts.shelter.played < facts.shelter.best) theme = "king-safety";
  else if (material(start) <= 26 && best.piece === "k" && centreDistance(best.to) < centreDistance(best.from) && played.piece !== "k") theme = "endgame-king";
  else if (played.piece === "p" && facts.pawns.played.total > facts.pawns.best.total) theme = "pawn-structure";
  else if (facts.mobility.played !== null && facts.mobility.best !== null && facts.mobility.best - facts.mobility.played >= rules.mobilityGap) theme = "piece-activity";
  else if (played.piece !== "p" && played.piece !== "k" && (Number(played.to[1]) === (color === "w" ? 1 : 8) || (played.piece === "n" && /^[ah]/.test(played.to)))) theme = "piece-activity";
  const newIsolated = facts.pawns.played.isolated.filter((s) => !facts.pawns.best.isolated.includes(s));
  const newHoles = facts.pawns.played.holes.filter((s) => !facts.pawns.best.holes.includes(s));
  return { theme, facts: { ...facts, newIsolated, newHoles, side: color === "w" ? "white" : "black" } };
}

/** Per-theme summary over the player's analysed decisions. */
export function summarizeStrategy(rows, rules = STRATEGY_RULES) {
  const quiet = []; const errors = [];
  for (const row of rows) {
    let start = null; try { start = row.fen ? new Chess(row.fen) : null; } catch { start = null; }
    if (!start || (row.ply ?? 99) < rules.minPly) continue;
    if (row.patternId && TACTICAL.has(row.patternId)) continue;
    quiet.push(row);
    const c = classifyStrategic(row, rules);
    if (c) errors.push({ row, ...c });
  }
  const games = new Set(quiet.map((r) => r.gameId)).size;
  const per100 = (n) => (quiet.length ? Math.round((n / quiet.length) * 1000) / 10 : null);
  const themes = STRATEGY_THEMES.map((id) => {
    const list = errors.filter((e) => e.theme === id).sort((a, b) => b.row.loss - a.row.loss);
    return { id, errors: list.length, games: new Set(list.map((e) => e.row.gameId)).size, per100: per100(list.length), items: list };
  });
  const enough = quiet.length >= rules.minQuietDecisions;
  // "plan" is the catch-all, so a concrete theme with enough evidence is a better weekly focus.
  const ranked = themes.filter((t) => t.errors >= rules.minThemeErrors).sort((a, b) => (a.id === "plan") - (b.id === "plan") || b.errors - a.errors);
  return { version: rules.id, games, quietDecisions: quiet.length, strategicErrors: errors.length, per100: per100(errors.length),
    enough, focus: enough ? ranked[0]?.id ?? null : null, themes };
}

const NAMES = { p: "P", n: "N", b: "B", r: "R", q: "Q", k: "K" };
/**
 * Position facts for the explanation: full FEN, side to move, every piece by square and open / half-open files.
 * Claude gets the whole board instead of a few counters, and verification allows the squares pieces stand on.
 */
export function positionFacts(fen) {
  const chess = new Chess(fen); const pieces = { white: [], black: [] }; const pawnsOn = { w: new Set(), b: new Set() };
  for (const row of chess.board()) for (const p of row) if (p) {
    pieces[p.color === "w" ? "white" : "black"].push(`${NAMES[p.type]}${p.square}`);
    if (p.type === "p") pawnsOn[p.color].add(p.square[0]);
  }
  const files = "abcdefgh".split("");
  return { fen, toMove: chess.turn() === "w" ? "white" : "black", pieces,
    openFiles: files.filter((f) => !pawnsOn.w.has(f) && !pawnsOn.b.has(f)),
    halfOpenFor: { white: files.filter((f) => !pawnsOn.w.has(f) && pawnsOn.b.has(f)), black: files.filter((f) => !pawnsOn.b.has(f) && pawnsOn.w.has(f)) } };
}

/**
 * Moves and squares a strategic explanation may mention: the played move, the engine line, the checked squares and
 * the squares where pieces stand in the position.
 */
export function strategyTokens(facts) {
  const tokens = new Set();
  for (const side of ["white", "black"]) for (const p of facts.position?.pieces?.[side] ?? []) tokens.add(p.slice(1));
  const add = (san) => { if (!san) return; tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); };
  add(facts.playedSan); for (const s of facts.bestLine ?? [facts.bestSan]) add(s);
  for (const sq of [...(facts.pawns?.played?.isolated ?? []), ...(facts.pawns?.best?.isolated ?? []), ...(facts.newIsolated ?? []), ...(facts.newHoles ?? [])]) tokens.add(sq);
  return tokens;
}
const SAN_OR_SQUARE = /\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;

export function verifyStrategyText(text, facts) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1000) return { ok: false, reason: "too_long" };
  const allowed = strategyTokens(facts);
  const unknown = (text.match(SAN_OR_SQUARE) ?? []).filter((t) => !allowed.has(t) && !allowed.has(t.replace(/[+#]$/, "")));
  return unknown.length ? { ok: false, reason: "unverified_move", unknown } : { ok: true };
}

/** Engine line in SAN from the original position (for the "better plan" display). */
export function lineSan(fen, ucis, max = 6) {
  const chess = new Chess(fen); const out = [];
  for (const u of (ucis ?? []).slice(0, max)) { const m = play(chess, u); if (!m) break; out.push(m.san); }
  return out;
}
