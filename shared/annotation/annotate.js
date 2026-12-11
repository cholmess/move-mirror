/**
 * "Comenta tu partida" (annotate your whole game first), the way Dvoretsky, Yusupov and Botvinnik trained: the player
 * goes through the whole game without an engine, marks the moments they think mattered, and writes for each what
 * they thought, how they judged the move and the position, and what was better. Only then does the engine speak, and
 * what gets corrected is the reasoning, not only the moves:
 *  - critical moments: did you find the moments where the game turned (your clear mistakes)?
 *  - move judgment: your sign (!, ?, ?!...) against what the move cost;
 *  - evaluation: how you said you stood after the move, against the engine;
 *  - better move: the move you say was better, checked by the engine.
 * Positions you missed, or found without knowing the fix, go to spaced repetition.
 * Everything here is deterministic (chess.js plus engine numbers passed in). Version: game-annotation-v1.
 */
import { Chess } from "chess.js";
import { EVALS, evalBucket, lineToSan } from "../calculation/tree.js";

export const ANNOTATION_RULES = Object.freeze({
  id: "game-annotation-v1",
  // Marks the player may hand in: at least two, at most ten. Three to six is what we recommend.
  minMarks: 2,
  maxMarks: 10,
  recommended: [3, 6],
  // At most this many engine critical moments per game (the costliest clear mistakes).
  maxCritical: 5,
  // A mark counts as finding a critical moment when it is on that move or on one of the two plies before it
  // (the opponent's move that set the problem, or the player's own move that prepared it).
  windowBefore: 2,
  // Move quality in centipawns lost by the mover.
  goodCp: 30,
  inaccuracyCp: 80,
  mistakeCp: 200,
  // Evaluation within one step (winning / better / equal / worse / losing) counts as right.
  evalTolerance: 1,
  // A better move the player suggests counts as right when it loses at most this much against the engine's best.
  alternativeCp: 80,
  // Spaced repetition: positions that go to the queue are due this many days later.
  srsDelayDays: 1,
});

export const SYMBOLS = ["!!", "!", "!?", "?!", "?", "??"];
const EVAL_RANK = { winning: 2, better: 1, equal: 0, worse: -1, losing: -2 };

/** Move quality from the centipawns the mover lost. */
export function moveQuality(loss, rules = ANNOTATION_RULES) {
  if (!Number.isFinite(loss)) return null;
  if (loss <= rules.goodCp) return "good";
  if (loss <= rules.inaccuracyCp) return "inaccuracy";
  if (loss <= rules.mistakeCp) return "mistake";
  return "blunder";
}

/**
 * Does the player's sign agree with what the move cost? "?!" fits an inaccuracy, "?" and "??" a mistake or a
 * blunder, "!", "!!" and "!?" a good move. Inaccuracies are borderline: any sign but "!!" and "??" passes.
 */
export function symbolCheck(symbol, quality) {
  if (!symbol || !SYMBOLS.includes(symbol) || !quality) return null;
  const saysBad = symbol === "?!" || symbol === "?" || symbol === "??";
  if (quality === "inaccuracy") return symbol !== "!!" && symbol !== "??";
  if (quality === "good") return !saysBad;
  return saysBad;
}

/** Evaluation check: within one step is right; two or more steps too high is optimistic, too low pessimistic. */
export function evalCheck(given, engine, rules = ANNOTATION_RULES) {
  if (!EVALS.includes(given) || !EVALS.includes(engine)) return { ok: null, gap: null, direction: null };
  const diff = EVAL_RANK[given] - EVAL_RANK[engine];
  const gap = Math.abs(diff);
  return { ok: gap <= rules.evalTolerance, gap, direction: gap <= rules.evalTolerance ? null : diff > 0 ? "optimistic" : "pessimistic" };
}

/** The whole game, ply by ply, for the annotation board: SAN, UCI, mover and the position after each move. */
export function gamePlies(startingFen, movesUci) {
  const chess = new Chess(startingFen ?? undefined);
  const out = [];
  for (const [i, uci] of (movesUci ?? []).entries()) {
    const before = chess.fen();
    let move = null;
    try { move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { move = null; }
    if (!move) break;
    out.push({ ply: i + 1, moveNumber: Number(before.split(" ")[5]), color: move.color === "w" ? "white" : "black", san: move.san, uci, before, after: chess.fen() });
  }
  return out;
}

/** The engine's critical moments of a game: the player's costliest clear mistakes, in game order. */
export function criticalMoments(rows, gameId, rules = ANNOTATION_RULES) {
  return rows.filter((r) => r.gameId === gameId && r.patternId && !r.unclear)
    .sort((a, b) => (b.loss ?? 0) - (a.loss ?? 0)).slice(0, rules.maxCritical)
    .sort((a, b) => a.ply - b.ply);
}

/** Marks that find a critical moment at `ply`: on it, or on the plies just before it. */
export function marksFor(ply, marks, rules = ANNOTATION_RULES) {
  return marks.filter((m) => m.ply <= ply && m.ply >= ply - rules.windowBefore);
}

/**
 * Grades the annotation.
 * @param {object} input
 * @param {Array} input.plies gamePlies()
 * @param {Array} input.marks the player's marks: { ply, symbol, eval, thought, alternative: { uci, san } | null }
 * @param {Array} input.critical criticalMoments()
 * @param {"white"|"black"} input.playerColor
 * @param {object} input.engine per mark ply: { best: { uci, pv, score }, played: number, alternative: number|null }
 *   with every score from the mover's view, in centipawns (mates as ±100000).
 */
export function gradeAnnotation({ plies, marks, critical, playerColor, engine, rules = ANNOTATION_RULES }) {
  const byPly = new Map(plies.map((p) => [p.ply, p]));
  const graded = marks.map((m) => {
    const p = byPly.get(m.ply); const e = engine[m.ply] ?? null;
    const bestScore = e?.best?.score;
    const loss = Number.isFinite(bestScore) && Number.isFinite(e?.played) ? Math.max(0, bestScore - e.played) : null;
    const quality = moveQuality(loss, rules);
    // The evaluation is asked from the player's side, after the move.
    const afterForPlayer = Number.isFinite(e?.played) ? (p.color === playerColor ? e.played : -e.played) : null;
    const engineEval = evalBucket(afterForPlayer);
    const evaluation = evalCheck(m.eval, engineEval, rules);
    let alternative = null;
    if (m.alternative?.uci) {
      const altLoss = Number.isFinite(bestScore) && Number.isFinite(e?.alternative) ? Math.max(0, bestScore - e.alternative) : null;
      const sameAsPlayed = m.alternative.uci === p.uci;
      alternative = { san: m.alternative.san, loss: altLoss, quality: moveQuality(altLoss, rules), ok: sameAsPlayed ? false : altLoss === null ? null : altLoss <= rules.alternativeCp,
        better: Number.isFinite(e?.alternative) && Number.isFinite(e?.played) ? e.alternative > e.played : null, sameAsPlayed };
    }
    const bestSan = e?.best?.pv?.length ? lineToSan(p.before, e.best.pv.slice(0, 6)) : [];
    return {
      ply: m.ply, moveNumber: p.moveNumber, color: p.color, mine: p.color === playerColor, san: p.san,
      symbol: m.symbol ?? null, quality, loss, symbolOk: symbolCheck(m.symbol, quality),
      eval: m.eval ?? null, engineEval, evaluation,
      alternative, bestLine: bestSan, bestIsPlayed: e?.best?.uci === p.uci,
      critical: critical.some((c) => marksFor(c.ply, [m], rules).length > 0),
    };
  });

  const found = []; const missed = [];
  for (const c of critical) {
    const hit = marksFor(c.ply, marks, rules);
    const p = byPly.get(c.ply);
    const onMove = graded.find((g) => g.ply === c.ply) ?? null;
    const entry = {
      ply: c.ply, moveNumber: c.moveNumber ?? p?.moveNumber ?? null, played: p?.san ?? null, patternId: c.patternId, loss: c.loss ?? null,
      bestLine: lineToSan(c.fen, (c.referencePv ?? [c.referenceUci]).filter(Boolean).slice(0, 6)),
      refutation: lineToSan(c.fen, [c.moveUci, ...(c.replyPv ?? (c.replyUci ? [c.replyUci] : []))].slice(0, 6)).slice(1),
      markedAt: hit.map((m) => m.ply),
      // Found and fixed: the player marked this very move and named a move that works.
      fixed: Boolean(onMove?.alternative?.ok),
    };
    (hit.length ? found : missed).push(entry);
  }

  const count = (list, key) => ({ ok: list.filter((g) => g[key] === true).length, of: list.filter((g) => g[key] === true || g[key] === false).length });
  const evals = graded.map((g) => g.evaluation.ok);
  const alternatives = graded.filter((g) => g.alternative).map((g) => g.alternative.ok);
  const optimistic = graded.filter((g) => g.evaluation.direction === "optimistic").length;
  const pessimistic = graded.filter((g) => g.evaluation.direction === "pessimistic").length;
  // Spaced repetition: critical moments you missed, and the ones you found without a move that works.
  const toReview = critical.filter((c) => missed.some((m) => m.ply === c.ply) || found.some((f) => f.ply === c.ply && !f.fixed)).map((c) => c.ply);

  return {
    version: rules.id,
    marks: graded,
    critical: { total: critical.length, found, missed },
    checks: {
      critical: { ok: found.length, of: critical.length },
      symbols: count(graded, "symbolOk"),
      evaluation: { ok: evals.filter((v) => v === true).length, of: evals.filter((v) => v !== null).length, optimistic, pessimistic },
      alternatives: { ok: alternatives.filter((v) => v === true).length, of: alternatives.filter((v) => v !== null).length },
    },
    // The habit that matters most, from the weakest part of the annotation (fixed order of priority).
    habit: habitFor({ critical, missed, graded, optimistic, pessimistic }),
    toReview,
  };
}

function habitFor({ critical, missed, graded, optimistic, pessimistic }) {
  if (critical.length && missed.length / critical.length > 0.5) return "find_turning_points";
  if (optimistic >= 2 && optimistic > pessimistic) return "optimistic_eval";
  if (graded.some((g) => g.alternative && g.alternative.ok === false)) return "check_alternatives";
  const symbols = graded.filter((g) => g.symbolOk !== null);
  if (symbols.length && symbols.filter((g) => !g.symbolOk).length / symbols.length > 0.5) return "judge_moves";
  if (pessimistic >= 2) return "pessimistic_eval";
  if (graded.filter((g) => g.mine).length < graded.length / 3) return "own_moves";
  return "keep_going";
}

const SAN_OR_SQUARE = /\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;

/** Moves and squares the coach comment on an annotation may mention: the moves in the facts and their squares. */
export function annotationTokens(facts) {
  const tokens = new Set();
  const add = (san) => { if (!san) return; tokens.add(san); tokens.add(san.replace(/[+#]$/, "")); for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq); };
  for (const m of facts.marked ?? []) { add(m.played); add(m.player_better_move); for (const s of m.engine_best_line ?? []) add(s); }
  for (const m of facts.missed ?? []) { add(m.played); for (const s of m.engine_best_line ?? []) add(s); for (const s of m.refutation ?? []) add(s); }
  for (const c of facts.claims ?? []) for (const sq of String(c.text ?? "").match(/[a-h][1-8]/g) ?? []) tokens.add(sq);
  return tokens;
}

export function verifyAnnotationFeedback(text, facts) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1600) return { ok: false, reason: "too_long" };
  const allowed = annotationTokens(facts);
  const unknown = (text.match(SAN_OR_SQUARE) ?? []).filter((t) => !allowed.has(t) && !allowed.has(t.replace(/[+#]$/, "")));
  return unknown.length ? { ok: false, reason: "unverified_move", unknown } : { ok: true };
}
