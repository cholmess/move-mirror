/**
 * "Cálculo serio" (serious calculation), the way strong coaches train it (Kotov, Dvoretsky, Aagaard): a few hard
 * positions, plenty of time, no moving the pieces, and the whole tree of variations written down before the move.
 * What gets corrected is the tree, not only the move:
 *  - candidates: did your candidate moves include one that works?
 *  - defence: for the move you chose, did you look at the opponent's strongest reply, or at one just as good?
 *  - evaluation: at the end of your main line, did you judge the position right?
 *  - decision: is the move you chose good?
 * Everything here is deterministic (chess.js plus engine numbers passed in). Version: serious-calc-v2.
 */
import { Chess } from "chess.js";

export const CALC_RULES = Object.freeze({
  id: "serious-calc-v2",
  positionsPerSession: 3,
  minutesPerPosition: 15,
  weeklyTarget: 2,
  maxLines: 8,
  maxPlies: 14,
  maxCandidatesAnalysed: 4,
  // Engine move quality from the solver's view, in centipawns below the best move.
  bestMarginCp: 30,
  goodMarginCp: 80,
  dubiousMarginCp: 200,
  // An opponent's reply this close to the strongest one is just as good a defence.
  replyMarginCp: 30,
  // A session counts for the week once this many positions are corrected.
  minGradedForWeek: 2,
  // Own positions: the engine's best line must be at least this long, and the mistake at least this costly.
  minPvPlies: 3,
  minOwnLossCp: 150,
});

/** The player's verdict at the end of a line, from their own side. */
export const EVALS = ["winning", "better", "equal", "worse", "losing"];
const EVAL_RANK = { winning: 2, better: 1, equal: 0, worse: -1, losing: -2 };

/** Engine score (solver's view, numeric with mates as ±100000) to one of the five verdicts. */
export function evalBucket(numeric) {
  if (!Number.isFinite(numeric)) return null;
  if (numeric >= 200) return "winning";
  if (numeric >= 70) return "better";
  if (numeric > -70) return "equal";
  if (numeric > -200) return "worse";
  return "losing";
}

/** Score from the side to move's view as one number; mates are large. */
export function numericScore(score) {
  if (!score) return null;
  if (Number.isFinite(score.numeric)) return score.numeric;
  if (Number.isFinite(score.mate)) return score.mate > 0 ? 100_000 - score.mate : -100_000 - score.mate;
  return Number.isFinite(score.cp) ? score.cp : null;
}

// Spanish (D T A C R) and German (D T L S K) piece letters. R is a rook in English but the king in Spanish: both
// readings are tried, and the one that is legal wins.
const PIECE_READINGS = { D: ["Q"], T: ["R"], A: ["B"], C: ["N"], L: ["B"], S: ["N"], R: ["R", "K"], K: ["K"], Q: ["Q"], B: ["B"], N: ["N"] };

const strip = (san) => san.replace(/[+#!?]/g, "").replace(/x/g, "").replace(/=/g, "");

function readToken(chess, raw) {
  let token = raw.replace(/[!?]+$/g, "").replace(/^0-0-0/, "O-O-O").replace(/^0-0/, "O-O").replace(/^o-o-o$/i, "O-O-O").replace(/^o-o$/i, "O-O");
  token = token.replace(/=?([DTACLS])$/, (_, p) => `=${({ D: "Q", T: "R", A: "B", C: "N", L: "B", S: "N" })[p]}`);
  const legal = chess.moves();
  const byKey = new Map(legal.map((san) => [strip(san), san]));
  const first = token[0];
  const readings = PIECE_READINGS[first] && token.length > 2 && !/^[a-h]/.test(token) ? PIECE_READINGS[first].map((p) => p + token.slice(1)) : [token];
  for (const r of readings) {
    const hit = byKey.get(strip(r));
    if (hit) return hit;
  }
  // Long form ("Ng1f3") and other forms chess.js accepts.
  for (const r of readings) {
    try { const probe = new Chess(chess.fen()); const m = probe.move(r, { strict: false }); if (m) return m.san; } catch { /* not legal */ }
  }
  return null;
}

/**
 * Reads one written line ("1. Cxe5 dxe5 2. Dh5+ g6", "Nxe5 dxe5 Qh5+") from the position. Move numbers and
 * annotations are ignored. Returns the moves in SAN and UCI; on the first move that is not legal it stops and says where.
 */
export function parseLine(fen, text, { maxPlies = CALC_RULES.maxPlies } = {}) {
  const chess = new Chess(fen);
  const tokens = String(text ?? "").replace(/\d+\.(\.\.)?/g, " ").replace(/…/g, " ").split(/[\s,;]+/).map((t) => t.trim()).filter((t) => t && !/^\.+$/.test(t));
  const san = []; const uci = [];
  for (let i = 0; i < tokens.length; i++) {
    if (san.length >= maxPlies) return { san, uci, error: { index: i, token: tokens[i], reason: "too_long" } };
    const read = readToken(chess, tokens[i]);
    if (!read) return { san, uci, error: { index: i, token: tokens[i], reason: "illegal" } };
    const move = chess.move(read);
    san.push(move.san); uci.push(move.from + move.to + (move.promotion ?? ""));
  }
  return { san, uci, error: san.length ? null : { index: 0, token: "", reason: "empty" } };
}

/** UCI line to SAN from a position; stops at the first illegal move. */
export function lineToSan(fen, ucis = []) {
  const chess = new Chess(fen); const out = [];
  for (const u of ucis) {
    try { const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); if (!m) break; out.push(m.san); } catch { break; }
  }
  return out;
}

/** FEN at the end of a UCI line. */
export function fenAfter(fen, ucis = []) {
  const chess = new Chess(fen);
  for (const u of ucis) { try { chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return null; } }
  return chess.fen();
}

/**
 * The player's tree: lines grouped by their first move. `lines` are already parsed ({ uci, san, eval }).
 * @returns {{ candidates: string[], byCandidate: Record<string, number[]> }}
 */
export function treeShape(lines) {
  const candidates = []; const byCandidate = {};
  lines.forEach((line, i) => {
    const first = line.uci?.[0]; if (!first) return;
    if (!byCandidate[first]) { byCandidate[first] = []; candidates.push(first); }
    byCandidate[first].push(i);
  });
  return { candidates, byCandidate };
}

function verdictFor(loss, rules) {
  if (!Number.isFinite(loss)) return "unknown";
  if (loss <= rules.bestMarginCp) return "best";
  if (loss <= rules.goodMarginCp) return "good";
  if (loss <= rules.dubiousMarginCp) return "dubious";
  return "bad";
}

/** The opponent's replies that defend as well as the strongest one, the strongest first. */
export function equalReplies(replies, strongest, rules = CALC_RULES) {
  const scored = (replies ?? []).filter((r) => Number.isFinite(r.score)).sort((a, b) => (b.uci === strongest) - (a.uci === strongest) || b.score - a.score);
  const top = Math.max(...scored.map((r) => r.score));
  const good = scored.filter((r) => r.uci === strongest || top - r.score <= rules.replyMarginCp);
  return strongest && !good.some((r) => r.uci === strongest) ? [{ uci: strongest }, ...good] : good;
}

/**
 * Grades the tree against the engine.
 * @param {object} input
 * @param {string} input.fen root position
 * @param {Array<{uci: string[], san: string[], eval: string|null}>} input.lines the player's parsed lines
 * @param {string} input.chosenUci the move the player decided to play (must be a candidate)
 * @param {object} input.engine
 *   root: [{ uci (first move), pv: string[], score: number (solver's view) }], best first;
 *   after: { [candidateUci]: { replyPv: string[], score: number (solver's view, after the candidate) } };
 *   replies: [{ uci, pv?: string[], score: number (opponent's view) }] opponent's replies to the chosen move, any
 *     order; without them only the first move of the chosen move's replyPv counts;
 *   lineEnds: (number|null)[] engine score at the end of each line, solver's view.
 */
export function gradeTree({ fen, lines, chosenUci, engine, rules = CALC_RULES }) {
  const best = engine.root[0]?.score ?? null;
  const valueOf = (uci) => {
    if (Number.isFinite(engine.after?.[uci]?.score)) return engine.after[uci].score;
    const hit = engine.root.find((l) => l.uci === uci);
    return hit && Number.isFinite(hit.score) ? hit.score : null;
  };
  const lossOf = (uci) => { const v = valueOf(uci); return Number.isFinite(v) && Number.isFinite(best) ? Math.max(0, best - v) : null; };
  const shape = treeShape(lines);
  const candidates = shape.candidates.map((uci) => {
    const loss = lossOf(uci);
    return { uci, san: lineToSan(fen, [uci])[0] ?? uci, loss, verdict: verdictFor(loss, rules), lines: shape.byCandidate[uci] };
  });
  // Moves that work: the engine's top moves within the "good" margin of the best one.
  const working = engine.root.filter((l) => Number.isFinite(l.score) && Number.isFinite(best) && best - l.score <= rules.goodMarginCp).map((l) => l.uci);
  const foundWorking = candidates.some((c) => c.verdict === "best" || c.verdict === "good");

  const chosen = candidates.find((c) => c.uci === chosenUci) ?? null;
  const reply = engine.after?.[chosenUci]?.replyPv?.[0] ?? null;
  const chosenLines = chosen ? chosen.lines.map((i) => lines[i]) : [];
  const repliesSeen = [...new Set(chosenLines.map((l) => l.uci[1]).filter(Boolean))];
  const goodReplies = equalReplies(engine.replies, reply, rules);
  const seenReplies = goodReplies.filter((r) => repliesSeen.includes(r.uci));
  const sawDefence = reply ? seenReplies.length > 0 : null;
  // How far the player's line follows an engine line after the chosen move (plies, the chosen move included), through
  // the strongest reply or one just as good.
  const engineLines = [[chosenUci, ...(engine.after?.[chosenUci]?.replyPv ?? [])], ...goodReplies.map((r) => [chosenUci, r.uci, ...(r.pv ?? []).slice(1)])];
  let depth = 0;
  for (const l of chosenLines) for (const engineLine of engineLines) {
    let n = 0; while (n < l.uci.length && n < engineLine.length && l.uci[n] === engineLine[n]) n++;
    depth = Math.max(depth, n);
  }
  const afterChosen = reply ? fenAfter(fen, [chosenUci]) ?? fen : fen;
  const replySanOf = (uci) => lineToSan(afterChosen, [uci])[0] ?? uci;
  // Evaluation: every line with a verdict, compared with the engine at the end of that line.
  const evals = lines.map((l, i) => {
    const engineBucket = evalBucket(engine.lineEnds?.[i]);
    if (!l.eval || !engineBucket) return { line: i, given: l.eval ?? null, engine: engineBucket, gap: null };
    return { line: i, given: l.eval, engine: engineBucket, gap: Math.abs(EVAL_RANK[l.eval] - EVAL_RANK[engineBucket]) };
  });
  // The main line is the longest line of the chosen move.
  const main = chosenLines.length ? chosen.lines.reduce((a, b) => (lines[b].uci.length > lines[a].uci.length ? b : a)) : null;
  const mainEval = main === null ? null : evals[main];
  // An optimistic misjudgement (you thought it was good, it is bad) is the costly kind.
  const optimistic = evals.filter((e) => e.gap !== null && e.gap >= 2 && EVAL_RANK[e.given] > EVAL_RANK[e.engine]).map((e) => e.line);

  const checks = {
    candidates: { ok: foundWorking, found: candidates.filter((c) => c.verdict === "best" || c.verdict === "good").map((c) => c.san), count: candidates.length },
    defence: { ok: sawDefence, replyUci: reply, replySan: reply ? replySanOf(reply) : null, depth,
      seenSan: seenReplies.map((r) => replySanOf(r.uci)), equalSan: goodReplies.filter((r) => r.uci !== reply).map((r) => replySanOf(r.uci)) },
    evaluation: { ok: mainEval?.gap === null || mainEval === null ? null : mainEval.gap <= 1, exact: mainEval?.gap === 0, main, optimistic },
    decision: { ok: chosen ? chosen.verdict === "best" || chosen.verdict === "good" : false, verdict: chosen?.verdict ?? "unknown" },
  };
  const scored = Object.values(checks).filter((c) => c.ok !== null);
  return {
    version: rules.id,
    checks,
    score: { ok: scored.filter((c) => c.ok).length, of: scored.length },
    candidates,
    workingMoves: working.map((uci) => lineToSan(fen, [uci])[0] ?? uci),
    evals,
  };
}

/** Engine tree to show next to the player's: the top moves with their lines in SAN and a verdict. */
export function engineTree(fen, engine, { maxPlies = 8, rules = CALC_RULES } = {}) {
  const best = engine.root[0]?.score ?? null;
  return engine.root.map((l) => ({
    san: lineToSan(fen, l.pv.slice(0, maxPlies)),
    verdict: verdictFor(Number.isFinite(best) && Number.isFinite(l.score) ? best - l.score : null, rules),
    eval: evalBucket(l.score),
  }));
}

/**
 * Picks calculation positions from the player's analysed decisions: clear, costly mistakes where the engine's
 * answer is a real line (not a one-mover), most costly first, at most one per game, and not used before.
 */
export function pickOwnPositions(rows, { used = new Set(), count = CALC_RULES.positionsPerSession, focusPattern = null, rules = CALC_RULES } = {}) {
  const eligible = rows.filter((r) => r?.fen && r.moveUci && r.patternId && !r.unclear && !used.has(r.fen)
    && Array.isArray(r.referencePv) && r.referencePv.length >= rules.minPvPlies
    && (r.patternId === "missed-mate" || (Number.isFinite(r.loss) && r.loss >= rules.minOwnLossCp)));
  const sorted = [...eligible].sort((a, b) => (b.patternId === focusPattern) - (a.patternId === focusPattern) || (b.loss ?? 0) - (a.loss ?? 0));
  const games = new Set(); const out = [];
  for (const r of sorted) {
    if (out.length >= count) break;
    if (games.has(r.gameId)) continue;
    games.add(r.gameId); out.push(r);
  }
  return out;
}

/** Long puzzles (at least 3 moves for the solver) for players without enough own positions. */
export function pickPuzzlePositions(puzzles, { used = new Set(), count = CALC_RULES.positionsPerSession, target = 1500, seed = 0 } = {}) {
  const fit = puzzles.filter((p) => p.moves.length >= 6 && !used.has(p.id) && p.rating >= target && p.rating <= target + 400);
  const out = []; const step = fit.length ? Math.max(1, Math.floor(fit.length / (count + 1))) : 1;
  for (let i = 0; i < count && fit.length; i++) out.push(fit[(seed + i * step) % fit.length]);
  return [...new Map(out.map((p) => [p.id, p])).values()];
}

const SAN_OR_SQUARE = /\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;

/** Moves and squares coach feedback on a tree may mention: the engine lines, the player's lines, where pieces stand. */
export function calcTokens(facts) {
  const tokens = new Set();
  const add = (san) => { if (!san) return; tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); };
  for (const side of ["white", "black"]) for (const p of facts.position?.pieces?.[side] ?? []) tokens.add(p.slice(1));
  for (const l of facts.engine_lines ?? []) for (const s of l.moves ?? []) add(s);
  for (const l of facts.player_lines ?? []) for (const s of l.moves ?? []) add(s);
  add(facts.chosen); add(facts.strongest_reply); for (const s of facts.equally_good_replies ?? []) add(s);
  return tokens;
}

export function verifyCalcFeedback(text, facts) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1400) return { ok: false, reason: "too_long" };
  const allowed = calcTokens(facts);
  const unknown = (text.match(SAN_OR_SQUARE) ?? []).filter((t) => !allowed.has(t) && !allowed.has(t.replace(/[+#]$/, "")));
  return unknown.length ? { ok: false, reason: "unverified_move", unknown } : { ok: true };
}
