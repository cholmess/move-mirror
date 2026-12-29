/**
 * Level exam ("Examen de nivel"): long tactics, one endgame and one defence played out against the engine, in one
 * sitting (rules in shared/exam/exam.js). State lives in the daily store under `exam`; it never writes pattern
 * mastery, transfer cohorts or the ledger. The engine is needed to pick and play the defence.
 */
import { randomUUID, randomInt } from "node:crypto";
import { Chess } from "chess.js";
import { checkStep } from "../../shared/daily/cards.js";
import { checkAlternative } from "../../shared/evaluation/alternative.js";
import { numericScore } from "../../shared/calculation/tree.js";
import { puzzleKey } from "../../shared/positions/seen.js";
import {
  EXAM_RULES, examSpec, pickPuzzles, defenseCandidates, judgeDefense, defenseFloor, puzzleLimitMs, examOutcome,
  graduatedLevel, recommendedLevel, cooldownUntil, isEndgame, ownMovesOf, applyUci, sanLine,
} from "../../shared/exam/exam.js";

export const EXAM_ENGINE = Object.freeze({ pickNodes: 500_000, playNodes: 300_000 });
// A move that arrives this long after the clock ran out still counts as late (network, slow phones).
const GRACE_MS = 2_000;

export function createExamService({ store, puzzleRows = () => [], recentPositions = () => new Map(), playerLevel = () => null, analyse = null, now = () => Date.now(), seed = () => randomInt(1, 2 ** 31) }) {
  const state = () => store.read().exam ?? { sessions: [] };
  const mutate = (fn) => store.mutate((s) => { s.exam ??= { sessions: [] }; return fn(s.exam); });
  const iso = () => new Date(now()).toISOString();
  const level = () => { try { const l = playerLevel(); return Number.isFinite(l) ? l : null; } catch { return null; } };

  // Exams whose last move the engine is checking: their clock is stopped meanwhile.
  const checking = new Set();

  const active = () => state().sessions.find((s) => !s.finishedAt) ?? null;
  function find(id) {
    const s = state().sessions.find((x) => x.id === id);
    if (!s) throw new Error("exam_not_found");
    return s;
  }

  function overview() {
    const sessions = state().sessions;
    const t = now();
    const levels = EXAM_RULES.levels.map((l) => {
      const spec = examSpec(l);
      const mine = sessions.filter((s) => s.level === l && s.finishedAt);
      const passed = mine.filter((s) => s.outcome === "passed").sort((a, b) => a.finishedAt.localeCompare(b.finishedAt))[0] ?? null;
      return { level: l, ownMoves: spec.ownMoves, defenseMoves: spec.defense.moves, tactics: spec.tactics,
        status: passed ? "passed" : mine.length ? "failed" : "none", passedAt: passed?.finishedAt ?? null,
        attempts: mine.length, cooldownUntil: passed ? null : cooldownUntil(sessions, l, t) };
    });
    const a = active();
    const history = sessions.filter((s) => s.finishedAt).slice(-10).reverse().map(summary);
    return { rules: EXAM_RULES, engine: Boolean(analyse), bank: puzzleRows().length > 0, level: level(),
      graduated: graduatedLevel(sessions), recommended: recommendedLevel(level(), sessions), levels,
      active: a ? { id: a.id, level: a.level, done: a.items.filter((i) => i.result).length, total: a.items.length } : null, history };
  }

  function summary(s) {
    const tactics = s.items.filter((i) => i.kind === "tactic");
    return { id: s.id, level: s.level, outcome: s.outcome, startedAt: s.startedAt, finishedAt: s.finishedAt,
      tactics: { solved: tactics.filter((i) => i.result === "passed").length, total: tactics.length },
      endgame: s.items.find((i) => i.kind === "endgame")?.result ?? null, defense: s.items.find((i) => i.kind === "defense")?.result ?? null };
  }

  async function engineLines(fen, multiPv, nodes) {
    const out = await analyse(fen, { multiPv, nodes });
    return (out?.lines ?? []).map((l) => ({ uci: l.firstMoveUci, pv: l.pvUci ?? [], score: numericScore(l.score) }));
  }

  /** The defence: the first candidate where the best defence is an only move, else the first holdable one. */
  async function pickDefense(rows, spec, used, s) {
    let fallback = null;
    for (const p of defenseCandidates(rows, { rating: spec.rating, used, seed: s })) {
      const chess = new Chess(p.fen); const setup = applyUci(chess, p.moves[0]);
      if (!setup || chess.isGameOver()) continue;
      const fen = chess.fen();
      const lines = await engineLines(fen, 2, EXAM_ENGINE.pickNodes);
      const judged = judgeDefense(lines);
      if (!judged.ok) continue;
      const item = { kind: "defense", puzzleId: p.id, rating: p.rating, startFen: fen, lastMoveUci: setup.lan ?? p.moves[0],
        startEval: lines[0].score, bestUci: lines[0].uci, onlyMove: judged.onlyMove };
      if (judged.onlyMove) return item;
      fallback ??= item;
    }
    return fallback;
  }

  function puzzleItem(kind, p) {
    return { kind, puzzleId: p.id, rating: p.rating, themes: p.themes, fen: p.fen, setupUci: p.moves[0], solution: p.moves.slice(1),
      ownMoves: ownMovesOf(p), limitMs: puzzleLimitMs(p), step: 0, played: [] };
  }

  async function start(levelInput) {
    const lvl = Number(levelInput);
    if (!EXAM_RULES.levels.includes(lvl)) throw new Error("invalid_level");
    const existing = active();
    if (existing) {
      if (existing.level === lvl) return view(existing.id);
      throw new Error("exam_in_progress");
    }
    if (!analyse) throw new Error("engine_unavailable");
    const sessions = state().sessions;
    if (cooldownUntil(sessions, lvl, now())) throw new Error("cooldown");
    const bank = puzzleRows();
    if (!bank.length) throw new Error("no_puzzles");
    // Puzzles met lately in another mode would not measure the level; a small bank still has to fill the exam.
    const recent = recentPositions();
    const unseen = bank.filter((p) => !recent.has(puzzleKey(p.id)));
    const rows = unseen.length >= bank.length / 2 ? unseen : bank;
    const spec = examSpec(lvl);
    const used = new Set(sessions.flatMap((s) => s.items.map((i) => i.puzzleId)));
    const s0 = seed();
    const tactics = pickPuzzles(rows, { count: spec.tactics, rating: spec.rating, ownMoves: spec.ownMoves, filter: (p) => !isEndgame(p), used, seed: s0 });
    const tacticIds = new Set(tactics.picked.map((p) => p.id));
    const endgame = pickPuzzles(rows, { count: 1, rating: spec.rating, ownMoves: spec.endgameOwnMoves, filter: isEndgame, used: new Set([...used, ...tacticIds]), seed: s0 + 11 });
    if (tactics.picked.length < spec.tactics || !endgame.picked.length) throw new Error("no_puzzles");
    const defense = await pickDefense(rows, spec, new Set([...used, ...tacticIds, endgame.picked[0].id]), s0 + 23);
    if (!defense) throw new Error("no_defense");
    const at = iso();
    const items = [
      ...tactics.picked.map((p) => puzzleItem("tactic", p)),
      puzzleItem("endgame", endgame.picked[0]),
      { ...defense, fen: defense.startFen, movesUci: [], evals: [], floor: defenseFloor(defense.startEval, spec.defense.margin), target: spec.defense.moves },
    ].map((it, index) => ({ index, ...it, servedAt: null, finishedAt: null, result: null, reason: null }));
    const session = { id: randomUUID(), version: EXAM_RULES.id, level: lvl, spec, relaxed: tactics.relaxed || endgame.relaxed,
      startedAt: at, finishedAt: null, outcome: null, items };
    mutate((e) => { e.sessions.push(session); e.sessions = e.sessions.slice(-100); });
    return view(session.id);
  }

  /** Position the solver sees for a puzzle item: after the setup move and the steps played so far. */
  function puzzlePosition(it) {
    const chess = new Chess(it.fen);
    let last = applyUci(chess, it.setupUci);
    for (const uci of it.solution.slice(0, it.step * 2)) last = applyUci(chess, uci) ?? last;
    return { fen: chess.fen(), lastMove: last ? { from: last.from, to: last.to } : null };
  }

  function itemDto(it) {
    const base = { index: it.index, kind: it.kind, rating: it.rating, servedAt: it.servedAt, result: it.result, reason: it.reason };
    if (it.kind === "defense") {
      const chess = new Chess(it.fen);
      const defender = new Chess(it.startFen).turn() === "w" ? "white" : "black";
      const lastUci = it.movesUci.at(-1) ?? it.lastMoveUci;
      const dto = { ...base, fen: it.fen, orientation: defender, solverColor: defender, target: it.target,
        movesDone: Math.ceil(it.movesUci.length / 2), movesSan: sanLine(it.startFen, it.movesUci),
        lastMove: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null, turn: chess.turn() === "w" ? "white" : "black" };
      if (!it.result) return dto;
      return { ...dto, startFen: it.startFen, startEval: it.startEval, floor: it.floor, evals: it.evals, puzzleId: it.puzzleId,
        heldBySan: it.heldByUci ? sanLine(it.failFen ?? it.fen, [it.heldByUci])[0] ?? null : null,
        refutationSan: it.refutationUci?.length ? sanLine(it.failAfterFen ?? it.fen, it.refutationUci.slice(0, 6)) : [] };
    }
    const pos = puzzlePosition(it);
    const solverColor = new Chess(pos.fen).turn() === "w" ? "white" : "black";
    const dto = { ...base, fen: pos.fen, lastMove: pos.lastMove, orientation: it.result ? orientationOf(it) : solverColor, solverColor: it.result ? orientationOf(it) : solverColor,
      ownMoves: it.ownMoves, step: it.step, limitMs: it.limitMs };
    if (!it.result) return dto;
    const startChess = new Chess(it.fen); applyUci(startChess, it.setupUci);
    return { ...dto, startFen: startChess.fen(), solutionSan: sanLine(startChess.fen(), it.solution), playedSan: it.played.length ? sanLine(startChess.fen(), [...it.solution.slice(0, it.step * 2), it.played.at(-1)]).at(-1) ?? null : null,
      themes: it.themes, puzzleId: it.puzzleId };
  }
  const orientationOf = (it) => { const c = new Chess(it.fen); applyUci(c, it.setupUci); return c.turn() === "w" ? "white" : "black"; };

  function view(id) {
    expireLate(id);
    const s = find(id);
    const current = s.finishedAt ? null : s.items.findIndex((i) => !i.result);
    return { id: s.id, level: s.level, spec: s.spec, relaxed: s.relaxed, startedAt: s.startedAt, finishedAt: s.finishedAt, outcome: s.outcome,
      current: current === -1 ? null : current, items: s.items.map(itemDto),
      tacticFails: s.items.filter((i) => i.kind === "tactic" && i.result === "failed").length };
  }

  /** A puzzle whose clock ran out while nobody was moving counts as missed on the next look. */
  function expireLate(id) {
    if (checking.has(id)) return;
    const s = find(id);
    if (s.finishedAt) return;
    const it = s.items.find((i) => !i.result);
    if (!it || it.kind === "defense" || !it.servedAt) return;
    if (now() - Date.parse(it.servedAt) > it.limitMs + GRACE_MS) settle(id, it.index, "failed", "timeout");
  }

  /** Starts the current item's clock (the client calls it when the board is on screen). */
  function open(id) {
    const s = find(id);
    if (s.finishedAt) return view(id);
    const it = s.items.find((i) => !i.result);
    if (it && !it.servedAt) mutate((e) => { e.sessions.find((x) => x.id === id).items[it.index].servedAt = iso(); });
    return view(id);
  }

  /** Records an item's result and, when the exam is decided, finishes it. */
  function settle(id, index, result, reason, patch = {}) {
    mutate((e) => {
      const live = e.sessions.find((x) => x.id === id); const it = live.items[index];
      Object.assign(it, patch, { result, reason, finishedAt: iso() });
      const outcome = examOutcome(live.items, live.spec);
      if (outcome) { live.outcome = outcome; live.finishedAt = iso(); }
    });
  }

  function current(id) {
    const s = find(id);
    if (s.finishedAt) throw new Error("exam_finished");
    const it = s.items.find((i) => !i.result);
    if (!it) throw new Error("exam_finished");
    if (!it.servedAt) throw new Error("item_not_open");
    return { s, it };
  }

  async function move(id, uci) {
    expireLate(id);
    if (checking.has(id)) throw new Error("move_in_progress");
    const { it } = current(id);
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error("invalid_move");
    if (it.kind === "defense") return defenseMove(id, it, uci);
    const pos = puzzlePosition(it);
    const check = checkStep(pos.fen, it.solution, it.step, uci);
    if (check.reason === "illegal") throw new Error("invalid_move");
    const played = [...it.played, uci];
    if (!check.ok) return otherMove(id, it, uci, pos.fen, played);
    const reply = it.solution[it.step * 2 + 1];
    if (check.mate || !reply || !it.solution[it.step * 2 + 2]) { settle(id, it.index, "passed", check.mate && !check.exact ? "mate" : "solved", { played }); return { status: "passed", exam: view(id) }; }
    const replySan = sanLine(pos.fen, [uci, reply])[1] ?? null;
    mutate((e) => { const live = e.sessions.find((x) => x.id === id).items[it.index]; live.played = played; live.step += 1; });
    return { status: "continue", replySan, exam: view(id) };
  }

  /** A move that is not the puzzle's: it counts when the engine finds it just as good, and the puzzle ends there. */
  async function otherMove(id, it, uci, fen, played) {
    const since = now();
    let result;
    checking.add(id);
    try { result = await checkAlternative({ fen, playedUci: uci, line: it.solution.slice(it.step * 2), analyse }); } finally { checking.delete(id); }
    // Given up or abandoned while the engine was checking.
    const live = find(id);
    if (live.finishedAt || live.items[it.index].result) return { status: live.items[it.index].result ?? "failed", exam: view(id) };
    if (!result.verified) {
      // Not verified is not wrong: the puzzle stays open and gets back the time the check took.
      mutate((e) => { const item = e.sessions.find((x) => x.id === id).items[it.index]; item.servedAt = new Date(Date.parse(item.servedAt) + now() - since).toISOString(); });
      return { status: "unverified", exam: view(id) };
    }
    settle(id, it.index, result.accepted ? "passed" : "failed", result.accepted ? "alternative" : "wrong", { played });
    return { status: result.accepted ? "passed" : "failed", exam: view(id) };
  }

  async function defenseMove(id, it, uci) {
    const chess = new Chess(it.fen);
    const mv = applyUci(chess, uci);
    if (!mv) throw new Error("invalid_move");
    const moves = [...it.movesUci, uci];
    const fenBefore = it.fen;
    if (chess.isCheckmate() || chess.isDraw() || chess.isStalemate()) {
      settle(id, it.index, "passed", chess.isCheckmate() ? "mated_opponent" : "draw", { fen: chess.fen(), movesUci: moves });
      return { status: "passed", exam: view(id) };
    }
    const [reply] = await engineLines(chess.fen(), 1, EXAM_ENGINE.playNodes);
    if (!reply?.uci || !Number.isFinite(reply.score)) throw new Error("engine_unavailable");
    const evalAfter = -reply.score;
    const evals = [...it.evals, evalAfter];
    if (evalAfter < it.floor) {
      settle(id, it.index, "failed", "collapsed", { fen: chess.fen(), movesUci: moves, evals, heldByUci: it.bestUci, failFen: fenBefore,
        failAfterFen: chess.fen(), refutationUci: reply.pv.length ? reply.pv : [reply.uci] });
      return { status: "failed", exam: view(id) };
    }
    const replyMove = applyUci(chess, reply.uci);
    moves.push(reply.uci);
    const replySan = replyMove?.san ?? null;
    if (chess.isCheckmate()) {
      settle(id, it.index, "failed", "mated", { fen: chess.fen(), movesUci: moves, evals, heldByUci: it.bestUci, failFen: fenBefore, failAfterFen: chess.fen(), refutationUci: [] });
      return { status: "failed", replySan, exam: view(id) };
    }
    if (chess.isDraw() || chess.isStalemate() || Math.ceil(moves.length / 2) >= it.target) {
      settle(id, it.index, "passed", chess.isDraw() || chess.isStalemate() ? "draw" : "held", { fen: chess.fen(), movesUci: moves, evals });
      return { status: "passed", replySan, exam: view(id) };
    }
    const [next] = await engineLines(chess.fen(), 1, EXAM_ENGINE.playNodes);
    mutate((e) => {
      const live = e.sessions.find((x) => x.id === id).items[it.index];
      Object.assign(live, { fen: chess.fen(), movesUci: moves, evals, bestUci: next?.uci ?? null });
    });
    return { status: "continue", replySan, exam: view(id) };
  }

  /** Gives up the current item: it counts as missed. */
  function giveUp(id) {
    expireLate(id);
    const { it } = current(id);
    settle(id, it.index, "failed", "gave_up");
    return view(id);
  }

  /** Leaving an exam half-way counts as a failed attempt, so positions cannot be previewed for free. */
  function abandon(id) {
    const s = find(id);
    if (s.finishedAt) return view(id);
    mutate((e) => { const live = e.sessions.find((x) => x.id === id); live.outcome = "failed"; live.abandoned = true; live.finishedAt = iso(); });
    return view(id);
  }

  return { overview, start, view, open, move, giveUp, abandon };
}
