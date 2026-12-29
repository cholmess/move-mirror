/**
 * "Cálculo serio": twice a week, three hard positions, about 15 minutes each, with the whole tree of variations
 * written down before the move (see shared/calculation/tree.js). The engine then builds its own tree and the
 * player's tree is corrected check by check; Claude can word a coach comment on it, grounded in the same facts.
 * State lives in the daily store under `calc`; it never writes pattern mastery, transfer cohorts or the ledger.
 */
import { randomUUID } from "node:crypto";
import { Chess } from "chess.js";
import { CALC_RULES, EVALS, parseLine, gradeTree, engineTree, lineToSan, fenAfter, numericScore, evalBucket, pickOwnPositions, pickPuzzlePositions } from "../../shared/calculation/tree.js";
import { isoWeek, localDay } from "../../shared/daily/metrics.js";
import { positionFacts } from "../../shared/strategy/themes.js";
import { buildClaimFacts } from "../../shared/coach/claims.js";
import { positionKey, puzzleKey } from "../../shared/positions/seen.js";

// Engine budgets. The root gets three lines at the deep budget; the rest is lighter.
export const CALC_ENGINE = Object.freeze({ rootMultiPv: 3, rootNodes: 500_000, candidateNodes: 300_000, replyMultiPv: 5, replyNodes: 500_000, lineEndNodes: 150_000 });
const MAX_TEXT = 200;
const MAX_NOTE = 1000;

function applyUci(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

export function createCalcService({ store, patterns, puzzleRows = () => [], recentPositions = () => new Map(), puzzleTarget = () => null, focusPattern = () => null, weeklyTarget = () => null, analyse = null, explain = null, now = () => Date.now() }) {
  const state = () => store.read().calc ?? { sessions: [] };
  const mutate = (fn) => store.mutate((s) => { s.calc ??= { sessions: [] }; return fn(s.calc); });

  const graded = (session) => session.positions.filter((p) => p.result).length;
  const countsForWeek = (session) => graded(session) >= Math.min(CALC_RULES.minGradedForWeek, session.positions.length);
  const sessionAt = (session) => session.finishedAt ?? session.positions.map((p) => p.submittedAt).filter(Boolean).sort().at(-1) ?? session.startedAt;

  function active() {
    return state().sessions.find((s) => !s.finishedAt) ?? null;
  }

  function week() {
    const current = isoWeek(now());
    const done = state().sessions.filter((s) => countsForWeek(s) && isoWeek(sessionAt(s)) === current);
    // Sessions a week depend on the player's level (shared/coach/format.js); the rules' default otherwise.
    let target = null; try { target = weeklyTarget(); } catch { target = null; }
    return { week: current, done: done.length, target: Number.isInteger(target) && target > 0 ? target : CALC_RULES.weeklyTarget,
      today: done.some((s) => localDay(sessionAt(s)) === localDay(now())) };
  }

  function overview() {
    const sessions = state().sessions;
    const history = sessions.filter((s) => graded(s) > 0).slice(-8).reverse().map((s) => {
      const results = s.positions.filter((p) => p.result).map((p) => p.result.grade);
      const sum = (k) => results.filter((g) => g.checks[k].ok === true).length;
      return { id: s.id, at: sessionAt(s), finished: Boolean(s.finishedAt), positions: s.positions.length, graded: results.length,
        checks: { candidates: sum("candidates"), defence: sum("defence"), evaluation: sum("evaluation"), decision: sum("decision") } };
    });
    const a = active();
    return { rules: CALC_RULES, evals: EVALS, engine: Boolean(analyse), week: week(), active: a ? { id: a.id, graded: graded(a), total: a.positions.length } : null, history };
  }

  function usedKeys() {
    const used = new Set();
    for (const s of state().sessions) for (const p of s.positions) { used.add(p.fen); if (p.puzzleId) used.add(p.puzzleId); }
    return used;
  }

  /**
   * Three positions: the player's own costly mistakes first, long puzzles when there are not enough. Positions seen
   * lately in any mode wait, and only come back when neither source can fill the session.
   */
  function choosePositions() {
    const used = usedKeys();
    let rows = [];
    try { rows = patterns.decisionRows(); } catch { rows = []; }
    const recent = recentPositions();
    const seenLately = (r) => Boolean(r?.fen) && recent.has(positionKey(r.fen));
    const ownPosition = (r) => ({
      source: "own", fen: r.fen, gameId: r.gameId, moveNumber: r.moveNumber ?? null, patternId: r.patternId, playedUci: r.moveUci, puzzleId: null, rating: null,
    });
    const own = pickOwnPositions(rows.filter((r) => !seenLately(r)), { used, focusPattern: focusPattern() }).map(ownPosition);
    const missing = CALC_RULES.positionsPerSession - own.length;
    let puzzles = [];
    if (missing > 0) {
      const target = (puzzleTarget() ?? 1500) + 150;
      puzzles = pickPuzzlePositions(puzzleRows().filter((p) => !recent.has(puzzleKey(p.id))), { used, count: missing, target, seed: state().sessions.length * 7 }).map((p) => {
        const chess = new Chess(p.fen); const setup = applyUci(chess, p.moves[0]);
        return { source: "puzzle", fen: chess.fen(), gameId: null, moveNumber: null, patternId: null, playedUci: null, puzzleId: p.id, rating: p.rating,
          lastMove: setup ? { from: setup.from, to: setup.to } : null };
      });
    }
    const left = missing - puzzles.length;
    const games = new Set(own.map((p) => p.gameId));
    const repeats = left > 0 && recent.size
      ? pickOwnPositions(rows.filter((r) => seenLately(r) && !games.has(r.gameId)), { used, count: left, focusPattern: focusPattern() }).map(ownPosition)
      : [];
    return [...own, ...puzzles, ...repeats];
  }

  function start() {
    const existing = active();
    if (existing) return view(existing.id);
    if (!analyse) throw new Error("engine_unavailable");
    const positions = choosePositions();
    if (!positions.length) throw new Error("no_positions");
    const session = { id: randomUUID(), startedAt: new Date(now()).toISOString(), finishedAt: null,
      positions: positions.map((p, index) => ({ index, ...p, openedAt: null, submittedAt: null, lines: [], chosenUci: null, note: null, result: null, coach: null })) };
    mutate((c) => { c.sessions.push(session); c.sessions = c.sessions.slice(-60); });
    return view(session.id);
  }

  function find(id) {
    const s = state().sessions.find((x) => x.id === id);
    if (!s) throw new Error("session_not_found");
    return s;
  }

  function positionDto(p) {
    const chess = new Chess(p.fen);
    const color = chess.turn() === "w" ? "white" : "black";
    const base = { index: p.index, source: p.source, fen: p.fen, color, orientation: color, gameId: p.gameId, moveNumber: p.moveNumber,
      patternId: p.patternId, rating: p.rating, lastMove: p.lastMove ?? null, openedAt: p.openedAt, submittedAt: p.submittedAt };
    if (!p.result) return base;
    return { ...base, lines: p.lines, chosenUci: p.chosenUci, chosenSan: lineToSan(p.fen, [p.chosenUci])[0] ?? null, note: p.note,
      playedSan: p.playedUci ? lineToSan(p.fen, [p.playedUci])[0] ?? null : null, result: p.result, coach: p.coach };
  }

  function view(id) {
    const s = find(id);
    const current = s.positions.findIndex((p) => !p.result);
    return { id: s.id, startedAt: s.startedAt, finishedAt: s.finishedAt, rules: CALC_RULES, evals: EVALS,
      current: current === -1 ? null : current, positions: s.positions.map(positionDto) };
  }

  function position(id, index) {
    const s = find(id); const p = s.positions[index];
    if (!p) throw new Error("position_not_found");
    return { s, p };
  }

  /** Marks when the player first saw the position (for the time spent; there is no time limit). */
  function open(id, index) {
    const { p } = position(id, index);
    if (!p.openedAt) mutate((c) => { const live = c.sessions.find((x) => x.id === id); live.positions[index].openedAt = new Date(now()).toISOString(); });
    return view(id);
  }

  function parse(id, index, text) {
    const { p } = position(id, index);
    const r = parseLine(p.fen, String(text ?? "").slice(0, MAX_TEXT));
    return { san: r.san, uci: r.uci, error: r.error };
  }

  async function engineLines(fen, multiPv, nodes) {
    const out = await analyse(fen, { multiPv, nodes });
    return out.lines.map((l) => ({ uci: l.firstMoveUci, pv: l.pvUci ?? [], score: numericScore(l.score) }));
  }

  /** Score at the end of a line, from the solver's view. Mate and stalemate are read from the board. */
  async function lineEndScore(fen, uci, solver) {
    const end = fenAfter(fen, uci); if (!end) return null;
    const chess = new Chess(end);
    if (chess.isCheckmate()) return chess.turn() === solver ? -100_000 : 100_000;
    if (chess.isDraw() || chess.isStalemate()) return 0;
    const [top] = await engineLines(end, 1, CALC_ENGINE.lineEndNodes);
    if (!top || !Number.isFinite(top.score)) return null;
    return chess.turn() === solver ? top.score : -top.score;
  }

  /**
   * The opponent's replies to the chosen move, best first, scored from the opponent's view. A reply the player wrote
   * that is not in the engine's list is scored on its own when it could still be as good as the best one.
   */
  async function chosenReplies(fen, chosenUci, lines, solver) {
    const next = fenAfter(fen, [chosenUci]); const chess = new Chess(next);
    if (chess.isGameOver()) return [];
    const replies = (await engineLines(next, CALC_ENGINE.replyMultiPv, CALC_ENGINE.replyNodes)).filter((r) => r.uci && Number.isFinite(r.score));
    if (!replies.length || replies[0].score - replies.at(-1).score > CALC_RULES.replyMarginCp) return replies;
    const seen = new Set(lines.filter((l) => l.uci[0] === chosenUci && l.uci[1]).map((l) => l.uci[1]));
    for (const uci of seen) {
      if (replies.some((r) => r.uci === uci)) continue;
      const score = await lineEndScore(fen, [chosenUci, uci], solver);
      if (Number.isFinite(score)) replies.push({ uci, pv: [uci], score: -score });
    }
    return replies;
  }

  async function submit(id, index, input = {}) {
    const { p } = position(id, index);
    if (p.result) return view(id);
    if (!analyse) throw new Error("engine_unavailable");
    const raw = Array.isArray(input.lines) ? input.lines.slice(0, CALC_RULES.maxLines) : [];
    const lines = [];
    for (const [i, l] of raw.entries()) {
      const text = String(l?.text ?? "").slice(0, MAX_TEXT).trim();
      if (!text) continue;
      const r = parseLine(p.fen, text);
      if (r.error) { const e = new Error("invalid_line"); e.line = i; throw e; }
      lines.push({ text, san: r.san, uci: r.uci, eval: EVALS.includes(l?.eval) ? l.eval : null });
    }
    if (!lines.length) throw new Error("no_lines");
    const firsts = [...new Set(lines.map((l) => l.uci[0]))];
    const chosenUci = firsts.includes(input.chosenUci) ? input.chosenUci : firsts[0];
    const solver = new Chess(p.fen).turn();

    // Engine tree: the root's top lines, the reply to each of the player's candidates, and the end of each line.
    const root = await engineLines(p.fen, CALC_ENGINE.rootMultiPv, CALC_ENGINE.rootNodes);
    const after = {};
    for (const l of root) if (l.uci) after[l.uci] = { replyPv: l.pv.slice(1), score: l.score };
    for (const uci of firsts.slice(0, CALC_RULES.maxCandidatesAnalysed)) {
      if (after[uci]) continue;
      const fen = fenAfter(p.fen, [uci]); const chess = new Chess(fen);
      if (chess.isCheckmate()) { after[uci] = { replyPv: [], score: 100_000 }; continue; }
      if (chess.isDraw()) { after[uci] = { replyPv: [], score: 0 }; continue; }
      const [top] = await engineLines(fen, 1, CALC_ENGINE.candidateNodes);
      after[uci] = { replyPv: top?.pv ?? [], score: Number.isFinite(top?.score) ? -top.score : null };
    }
    // The chosen move also gets the opponent's best replies: any that defends as well as the strongest is right.
    const replies = await chosenReplies(p.fen, chosenUci, lines, solver);
    if (replies.length) after[chosenUci] = { replyPv: replies[0].pv, score: after[chosenUci]?.score ?? -replies[0].score };
    const lineEnds = [];
    for (const l of lines) lineEnds.push(await lineEndScore(p.fen, l.uci, solver));
    const engine = { root, after, replies, lineEnds };
    const grade = gradeTree({ fen: p.fen, lines, chosenUci, engine });
    const chosenReply = after[chosenUci]?.replyPv ?? [];
    const result = {
      grade,
      engineTree: engineTree(p.fen, engine),
      chosenLine: lineToSan(p.fen, [chosenUci, ...chosenReply.slice(0, 7)]),
      lineEnds: lineEnds.map(evalBucket),
      rootUci: root.map((l) => l.pv.slice(0, 8)),
      chosenReplyUci: chosenReply.slice(0, 7),
    };
    const at = new Date(now()).toISOString();
    mutate((c) => {
      const live = c.sessions.find((x) => x.id === id); const pos = live.positions[index];
      Object.assign(pos, { lines, chosenUci, note: typeof input.note === "string" ? input.note.slice(0, MAX_NOTE).trim() || null : null,
        submittedAt: at, openedAt: pos.openedAt ?? at, result });
      if (live.positions.every((x) => x.result)) live.finishedAt = at;
    });
    return view(id);
  }

  function finish(id) {
    find(id);
    mutate((c) => { const live = c.sessions.find((x) => x.id === id); live.finishedAt ??= new Date(now()).toISOString(); });
    return view(id);
  }

  /** Grounded facts for the coach: the position, both trees, the checks, and numbered claim facts. */
  function coachFacts(p) {
    const r = p.result;
    return {
      position: positionFacts(p.fen),
      engine_lines: r.engineTree.map((l) => ({ moves: l.san, quality: l.verdict, engine_eval: l.eval })),
      player_lines: p.lines.map((l, i) => ({ moves: l.san, player_eval: l.eval, engine_eval_at_end: r.lineEnds[i] ?? null })),
      chosen: lineToSan(p.fen, [p.chosenUci])[0] ?? null,
      chosen_quality: r.grade.checks.decision.verdict,
      strongest_reply: r.grade.checks.defence.replySan,
      equally_good_replies: r.grade.checks.defence.equalSan ?? [],
      engine_line_after_chosen: r.chosenLine,
      checks: {
        found_a_working_candidate: r.grade.checks.candidates.ok,
        looked_at_strongest_reply: r.grade.checks.defence.ok,
        main_line_evaluation_right: r.grade.checks.evaluation.ok,
        chosen_move_good: r.grade.checks.decision.ok,
        plies_matching_engine_line: r.grade.checks.defence.depth,
      },
      claims: buildClaimFacts({ fen: p.fen, playedUci: p.chosenUci, replyUci: r.chosenReplyUci ?? [], bestUci: r.rootUci?.[0] ?? [] }),
    };
  }

  async function coach(id, index, locale) {
    const { p } = position(id, index);
    if (!p.result) throw new Error("position_not_graded");
    if (p.coach?.status === "ok" && p.coach.locale === locale) return { coach: p.coach };
    const facts = coachFacts(p);
    const llm = explain?.coachCalc ? await explain.coachCalc({ facts, note: p.note, locale }) : { status: "unavailable", text: null };
    const value = { status: llm.status, text: llm.text ?? null, locale, explanationId: llm.explanationId ?? null };
    if (value.status === "ok") mutate((c) => { c.sessions.find((x) => x.id === id).positions[index].coach = value; });
    return { coach: value };
  }

  return { overview, week, start, view, open, parse, submit, finish, coach, coachFacts };
}
