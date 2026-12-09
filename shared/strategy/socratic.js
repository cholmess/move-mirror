/**
 * "Find the plan" as a coach would ask it: before you move, two short questions about the position, chosen from the
 * strategic theme and from what the board shows, plus your plan and what your opponent wants, in your own words.
 * Board questions have checked answers (chess.js), and several answers can be right. The move is still checked by the
 * engine, so a good move with the wrong reasons is told apart from understanding the position.
 */
import { Chess } from "chess.js";
import { kingShelter, pawnWeaknesses, strategyTokens } from "./themes.js";

export const SOCRATIC_VERSION = "find-plan-v1";
export const CONFIDENCE = [1, 2, 3];
const MAX_MOVES = { n: 8, b: 13, r: 14, q: 27 };
const PIECE_NAME = { n: "knight", b: "bishop", r: "rook", q: "queen" };
const HOME_MINORS = { w: ["b1", "g1", "c1", "f1"], b: ["b8", "g8", "c8", "f8"] };
const centreDistance = (sq) => Math.max(Math.abs(sq.charCodeAt(0) - 100.5), Math.abs(Number(sq[1]) - 4.5));

function withTurn(fen, color) { const p = fen.split(" "); p[1] = color; p[3] = "-"; try { return new Chess(p.join(" ")); } catch { return null; } }

/** Own pieces (not pawns or king) with their activity: legal moves over the most that piece type can have. */
export function pieceActivity(fen, color) {
  const chess = withTurn(fen, color); if (!chess) return [];
  const out = [];
  for (const row of chess.board()) for (const p of row) {
    if (!p || p.color !== color || !MAX_MOVES[p.type]) continue;
    const moves = chess.moves({ square: p.square, verbose: true }).length;
    out.push({ square: p.square, piece: p.type, moves, ratio: Math.round((moves / MAX_MOVES[p.type]) * 100) / 100 });
  }
  return out.sort((a, b) => a.ratio - b.ratio || a.moves - b.moves);
}

/** Holes in the opponent's camp: squares your pieces could use that no enemy pawn can ever attack again. */
export function opponentHoles(fen, color) {
  const enemy = color === "w" ? "b" : "w";
  return pawnWeaknesses(new Chess(fen), enemy).holes;
}

/** Enemy pieces attacking the squares around your king, and its pawn shelter. */
export function kingDanger(fen, color) {
  const chess = new Chess(fen); const enemy = color === "w" ? "b" : "w";
  const king = chess.board().flat().find((p) => p?.type === "k" && p.color === color);
  if (!king) return { attackers: 0, shelter: null, needsAttention: false };
  const f = king.square.charCodeAt(0); const r = Number(king.square[1]); const attackers = new Set();
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
    const sq = String.fromCharCode(f + df) + (r + dr);
    if (!/^[a-h][1-8]$/.test(sq)) continue;
    for (const a of chess.attackers(sq, enemy)) attackers.add(a);
  }
  const shelter = kingShelter(chess, color);
  return { attackers: attackers.size, shelter, needsAttention: attackers.size >= 2 || (shelter !== null && shelter < 2) || chess.inCheck() };
}

/**
 * The questions for one position. Each has an id, a kind ("square" = tap a square on the board, "choice", "text")
 * and, for checked questions, the accepted answers. Two board questions at most, so it never becomes a form.
 */
export function planQuestions({ fen, theme }) {
  const chess = new Chess(fen); const color = chess.turn();
  const activity = pieceActivity(fen, color);
  const danger = kingDanger(fen, color);
  const holes = opponentHoles(fen, color);
  const undeveloped = chess.board().flat().filter((p) => p && p.color === color && ["n", "b"].includes(p.type) && HOME_MINORS[color].includes(p.square)).map((p) => p.square);
  const king = chess.board().flat().find((p) => p?.type === "k" && p.color === color);
  const kingTargets = king ? chess.moves({ square: king.square, verbose: true }).filter((m) => centreDistance(m.to) < centreDistance(king.square)).map((m) => m.to) : [];

  const make = {
    // Several answers are fair: the three least mobile pieces, plus any minor piece still on its home square.
    "worst-piece": () => activity.length >= 2 && { id: "worst-piece", kind: "square", accepted: [...new Set([...activity.slice(0, 3).map((a) => a.square), ...undeveloped])], detail: activity.slice(0, 3),
      pieces: Object.fromEntries(activity.map((a) => [a.square, { piece: PIECE_NAME[a.piece], moves: a.moves, undeveloped: undeveloped.includes(a.square) }])) },
    "weak-square": () => holes.length > 0 && { id: "weak-square", kind: "square", accepted: holes },
    "king-safe": () => ({ id: "king-safe", kind: "choice", options: ["safe", "attention"], accepted: [danger.needsAttention ? "attention" : "safe"], detail: danger }),
    "king-target": () => kingTargets.length > 0 && { id: "king-target", kind: "square", accepted: kingTargets },
    "undeveloped": () => undeveloped.length > 0 && { id: "undeveloped", kind: "square", accepted: undeveloped },
  };
  const byTheme = { "piece-activity": "worst-piece", "pawn-structure": "weak-square", "king-safety": "king-safe", "endgame-king": "king-target", development: "undeveloped", plan: "worst-piece" };
  const order = [byTheme[theme] ?? "worst-piece"];
  // The second question follows the position: king first if it is in danger, then a target in the enemy camp,
  // then the worst piece.
  if (danger.needsAttention) order.push("king-safe");
  if (holes.length) order.push("weak-square");
  order.push("worst-piece", "king-safe");
  const board = [];
  for (const id of order) {
    if (board.length >= 2 || board.some((q) => q.id === id)) continue;
    const q = make[id]?.(); if (q) board.push(q);
  }
  return [...board,
    { id: "opponent-idea", kind: "text", accepted: null },
    { id: "plan", kind: "text", accepted: null },
    { id: "confidence", kind: "choice", options: CONFIDENCE.map(String), accepted: null }];
}

/**
 * Checks the answers. Returns per-question results and an overall reasoning verdict over the checked questions:
 * true (all right), false (any answered wrong), or null (nothing checkable, or a question left blank).
 */
export function checkPlanAnswers(questions, answers = {}) {
  const results = questions.filter((q) => q.accepted).map((q) => {
    const given = answers[q.id] ?? null;
    const correct = given !== null && q.accepted.includes(String(given));
    // Why each answer is right: for the worst piece, the piece on the square and how many squares it can move to.
    const why = q.pieces ? { accepted: q.accepted.map((sq) => ({ square: sq, ...(q.pieces[sq] ?? {}) })), given: given ? q.pieces[given] ?? null : null } : undefined;
    return { id: q.id, given, accepted: q.accepted, correct, ...(why ? { why } : {}) };
  });
  // A question left blank shows nothing about understanding: the reading is then unknown (null), not wrong.
  const unanswered = results.filter((r) => r.given === null).length;
  return { results, unanswered, reasoningCorrect: results.length && !unanswered ? results.every((r) => r.correct) : null };
}

/** SRS grade for a plan card: a right move with wrong reasons is "hard", so it comes back sooner. */
export function planGrade(baseGrade, { correct, reasoningCorrect }) {
  if (correct && reasoningCorrect === false && (baseGrade === "good" || baseGrade === "easy")) return "hard";
  return baseGrade;
}

/** Moves and squares Claude may name when coaching a plan: the strategy facts, the board answers and the player's own legal moves. */
export function planTokens(facts, candidates = []) {
  const tokens = strategyTokens(facts);
  // The game move, the line after the move made, and pieces named by square ("Bc8", "Qf5") where they stand.
  for (const san of [facts.gameSan, ...(facts.playedLine ?? [])]) if (san) { tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); }
  for (const side of ["white", "black"]) for (const p of facts.position?.pieces?.[side] ?? []) if (/^[KQRBN][a-h][1-8]$/.test(p)) tokens.add(p);
  for (const c of facts.claims ?? []) if (c.kind === "line") for (const san of [...(c.data?.best ?? []), ...(c.data?.played ?? [])]) { tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); }
  for (const c of facts.checks ?? []) for (const sq of [...(c.accepted ?? []), c.given]) if (typeof sq === "string" && /^[a-h][1-8]$/.test(sq)) tokens.add(sq);
  for (const san of candidates) { tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); }
  return tokens;
}
const SAN_OR_SQUARE = /\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;

export function verifyPlanFeedback(text, facts, candidates = []) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1200) return { ok: false, reason: "too_long" };
  const allowed = planTokens(facts, candidates);
  const unknown = (text.match(SAN_OR_SQUARE) ?? []).filter((t) => !allowed.has(t) && !allowed.has(t.replace(/[+#]$/, "")));
  return unknown.length ? { ok: false, reason: "unverified_move", unknown } : { ok: true };
}

/**
 * The checked lesson after a plan card, from the claim facts alone (no AI): why the engine's move is good, what the
 * move made does instead, and one idea to remember. Each part is null when the facts do not show it.
 */
export function planLesson({ claims = [], decisionCorrect, playedSan = null }) {
  const find = (pred) => claims.find(pred)?.data ?? null;
  const bestAttack = find((f) => f.kind === "threat" && f.data?.phase === "best-move");
  const playedAttack = find((f) => f.kind === "threat" && f.data?.phase === "played-move");
  const bestMaterial = find((f) => f.kind === "material" && f.data?.line === "best");
  const playedMaterial = find((f) => f.kind === "material" && f.data?.line === "played");
  const bestMate = find((f) => f.kind === "mate" && f.data?.line === "best" && !f.data?.against);
  const line = find((f) => f.kind === "line");
  const best = line?.best?.length ? { san: line.best[0], line: line.best.slice(0, 4), targets: bestAttack?.targets ?? [],
    delta: bestMaterial ? bestMaterial.delta : null, mate: Boolean(bestMate) } : null;
  const same = best && playedSan && best.san === playedSan;
  const played = !decisionCorrect && playedSan && !same ? { san: playedSan, line: (line?.played ?? []).slice(0, 4), targets: playedAttack?.targets ?? [],
    delta: playedMaterial ? playedMaterial.delta : null } : null;
  const gap = best?.delta !== null && best?.delta !== undefined ? best.delta - (played?.delta ?? 0) : null;
  const idea = !best ? null
    : best.mate ? "mate"
    : best.targets.length >= 2 && (played?.targets.length ?? 0) < 2 ? "double-attack"
    : gap !== null && gap >= 2 ? "win-material"
    : best.targets.length ? "tempo"
    : "compare";
  return { best, played, idea };
}

/**
 * Whether Claude's assessment fits the facts: when the move was wrong and the engine's move wins something concrete
 * (mate, a double attack the played move lacks, or 2+ pawns more material), the plan cannot be called a valid alternative.
 */
export function planAssessmentConsistent(parsed, facts) {
  if (!parsed || facts?.decisionCorrect || !parsed.alternative_valid) return { ok: true };
  const lesson = planLesson({ claims: facts?.claims ?? [], decisionCorrect: false, playedSan: facts?.playedSan ?? null });
  return lesson.idea && lesson.idea !== "compare" && lesson.idea !== "tempo" ? { ok: false, reason: "alternative_misses_concrete" } : { ok: true };
}
