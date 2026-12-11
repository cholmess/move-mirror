/**
 * "Comenta tu partida": the player annotates a whole game before any engine line is shown (see
 * shared/annotation/annotate.js), then the annotation is corrected: critical moments found or missed, move signs,
 * evaluations and better moves, plus an optional grounded Claude coach comment on the reasoning. Missed critical
 * moments, and the ones found without a move that works, go to the daily spaced-repetition queue from tomorrow.
 * State lives in the daily store under `annotations`, by game id.
 */
import { Chess } from "chess.js";
import { ANNOTATION_RULES, SYMBOLS, gamePlies, criticalMoments, gradeAnnotation } from "../../shared/annotation/annotate.js";
import { EVALS, parseLine, numericScore } from "../../shared/calculation/tree.js";
import { cardsFromRow } from "../../shared/daily/cards.js";
import { newCardState, DAY_MS } from "../../shared/daily/srs.js";
import { buildClaimFacts } from "../../shared/coach/claims.js";

export const ANNOTATION_ENGINE = Object.freeze({ nodes: 300_000 });
const MAX_THOUGHT = 1500;
const MAX_SUMMARY = 1500;
const MAX_ALT = 40;
const clip = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) || null : null);

export function createAnnotationService({ store, patterns, games, analyse = null, explain = null, now = () => Date.now() }) {
  const all = () => store.read().annotations ?? {};
  const mutate = (fn) => store.mutate((s) => { s.annotations ??= {}; return fn(s.annotations, s); });

  function findGame(gameId) {
    const game = patterns.personalGames().find((g) => g.id === gameId);
    if (!game) throw new Error("game_not_found");
    return game;
  }
  const playerColor = (game) => game.players.playerResolution.playerColor;
  const plies = (game) => gamePlies(game.chess.startingFen, game.chess.movesUci);
  const analysed = (gameId) => patterns.decisionRows().some((r) => r.gameId === gameId);

  /** Games to annotate: the recent ones, with whether they are analysed and how far the annotation is. */
  function list() {
    const rows = patterns.decisionRows(); const done = new Set(rows.map((r) => r.gameId)); const a = all();
    return { rules: ANNOTATION_RULES, engine: Boolean(analyse), games: games().slice(0, 30).map((g) => ({ ...g, analysed: done.has(g.id),
      marks: a[g.id]?.marks?.length ?? 0, submitted: Boolean(a[g.id]?.submittedAt) })) };
  }

  function view(gameId) {
    const game = findGame(gameId);
    const meta = games().find((g) => g.id === gameId) ?? null;
    const a = all()[gameId] ?? null;
    const base = { gameId, game: meta, playerColor: playerColor(game), rules: ANNOTATION_RULES, symbols: SYMBOLS, evals: EVALS,
      engine: Boolean(analyse), analysed: analysed(gameId),
      plies: plies(game).map(({ ply, moveNumber, color, san, uci, after }) => ({ ply, moveNumber, color, san, uci, fen: after })),
      startFen: new Chess(game.chess.startingFen ?? undefined).fen(),
      marks: a?.marks ?? [], summary: a?.summary ?? null, savedAt: a?.savedAt ?? null, submittedAt: a?.submittedAt ?? null };
    // Nothing from the engine before the annotation is handed in.
    if (!a?.submittedAt) return base;
    return { ...base, result: a.result, coach: a.coach ?? null };
  }

  /** Reads and validates the player's marks against the game. Better moves are parsed from the position before the move. */
  function cleanMarks(game, raw) {
    const byPly = new Map(plies(game).map((p) => [p.ply, p]));
    const out = new Map();
    for (const m of Array.isArray(raw) ? raw : []) {
      const ply = Number(m?.ply); const p = byPly.get(ply);
      if (!p || out.has(ply)) continue;
      let alternative = null;
      const altText = clip(m?.alternativeText, MAX_ALT);
      if (altText) {
        const r = parseLine(p.before, altText, { maxPlies: 1 });
        if (r.error) { const e = new Error("invalid_alternative"); e.ply = ply; throw e; }
        alternative = { text: altText, san: r.san[0], uci: r.uci[0] };
      }
      out.set(ply, { ply, symbol: SYMBOLS.includes(m?.symbol) ? m.symbol : null, eval: EVALS.includes(m?.eval) ? m.eval : null,
        thought: clip(typeof m?.thought === "string" ? m.thought.replace(/<\/?player_[a-z_]+>/gi, " ") : null, MAX_THOUGHT),
        source: m?.source === "voice" ? "voice" : "text", alternative });
    }
    const marks = [...out.values()].sort((a, b) => a.ply - b.ply);
    if (marks.length > ANNOTATION_RULES.maxMarks) throw new Error("too_many_marks");
    return marks;
  }

  /** Saves the annotation as a draft, as often as the player likes, until it is handed in. */
  function save(gameId, input = {}) {
    const game = findGame(gameId);
    if (all()[gameId]?.submittedAt) throw new Error("already_submitted");
    const marks = cleanMarks(game, input.marks);
    const summary = clip(input.summary, MAX_SUMMARY);
    const at = new Date(now()).toISOString();
    mutate((a) => { a[gameId] = { ...(a[gameId] ?? { startedAt: at }), gameId, marks, summary, savedAt: at, submittedAt: null }; });
    return view(gameId);
  }

  function parseAlternative(gameId, ply, text) {
    const game = findGame(gameId);
    const p = plies(game).find((x) => x.ply === Number(ply));
    if (!p) throw new Error("ply_not_found");
    const r = parseLine(p.before, String(text ?? "").slice(0, MAX_ALT), { maxPlies: 1 });
    return { san: r.san[0] ?? null, uci: r.uci[0] ?? null, error: r.error };
  }

  async function top(fen) {
    const out = await analyse(fen, { multiPv: 1, nodes: ANNOTATION_ENGINE.nodes });
    const l = out.lines[0];
    return l ? { uci: l.firstMoveUci, pv: l.pvUci ?? [], score: numericScore(l.score) } : null;
  }
  /** Score after `uci` from the mover's view; mate and draws read from the board. */
  async function scoreAfter(fen, uci) {
    const chess = new Chess(fen);
    try { chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
    if (chess.isCheckmate()) return 100_000;
    if (chess.isDraw() || chess.isStalemate()) return 0;
    const t = await top(chess.fen());
    return t && Number.isFinite(t.score) ? -t.score : null;
  }

  /** Puts the positions to review in the daily queue, due from tomorrow (an earlier due date is kept). */
  function queueForReview(rows, gameId) {
    const due = new Date(now() + ANNOTATION_RULES.srsDelayDays * DAY_MS).toISOString();
    const ids = [];
    mutate((a, s) => {
      s.cards ??= {};
      for (const row of rows) for (const card of cardsFromRow(row)) {
        const known = s.cards[card.id];
        const state = known?.state;
        if (!known) s.cards[card.id] = { ...card, fromAnnotation: gameId, state: { ...newCardState(now()), due } };
        else if (!state) s.cards[card.id] = { ...known, fromAnnotation: gameId, state: { ...newCardState(now()), due } };
        else if (Date.parse(state.due) > Date.parse(due)) s.cards[card.id] = { ...known, fromAnnotation: gameId, state: { ...state, due } };
        ids.push(card.id);
      }
    });
    return ids;
  }

  /** Hands the annotation in: the engine checks each mark, the critical moments are compared, and the misses are queued. */
  async function submit(gameId, input = {}) {
    const game = findGame(gameId);
    const existing = all()[gameId];
    if (existing?.submittedAt) return view(gameId);
    if (!analyse) throw new Error("engine_unavailable");
    const rows = patterns.decisionRows();
    if (!rows.some((r) => r.gameId === gameId)) throw new Error("not_analysed");
    const marks = cleanMarks(game, input.marks ?? existing?.marks);
    if (marks.length < ANNOTATION_RULES.minMarks) throw new Error("too_few_marks");
    const summary = input.summary !== undefined ? clip(input.summary, MAX_SUMMARY) : existing?.summary ?? null;
    const list = plies(game);
    const byPly = new Map(list.map((p) => [p.ply, p]));

    const engine = {};
    for (const m of marks) {
      const p = byPly.get(m.ply);
      const best = await top(p.before);
      const played = best?.uci === p.uci && Number.isFinite(best?.score) ? best.score : await scoreAfter(p.before, p.uci);
      const alternative = m.alternative?.uci ? (m.alternative.uci === best?.uci ? best.score : m.alternative.uci === p.uci ? played : await scoreAfter(p.before, m.alternative.uci)) : null;
      engine[m.ply] = { best, played, alternative };
    }
    const critical = criticalMoments(rows, gameId);
    const result = gradeAnnotation({ plies: list, marks, critical, playerColor: playerColor(game), engine });
    const queued = queueForReview(critical.filter((c) => result.toReview.includes(c.ply)), gameId);
    result.queued = queued.length;
    const at = new Date(now()).toISOString();
    mutate((a) => { a[gameId] = { ...(a[gameId] ?? { startedAt: at }), gameId, marks, summary, savedAt: at, submittedAt: at, result, coach: null }; });
    return view(gameId);
  }

  /**
   * Grounded facts for the coach: what the player marked and how each check came out, the moments they missed with
   * the engine's lines, and numbered claim facts for the (at most three) moments that matter most.
   */
  function coachFacts(gameId) {
    const game = findGame(gameId); const a = all()[gameId];
    const r = a.result; const color = playerColor(game);
    const rows = criticalMoments(patterns.decisionRows(), gameId);
    const meta = games().find((g) => g.id === gameId);
    const focus = [...r.critical.missed, ...r.critical.found.filter((f) => !f.fixed)].sort((x, y) => (y.loss ?? 0) - (x.loss ?? 0)).slice(0, 3);
    const claims = [];
    for (const f of focus) {
      const row = rows.find((x) => x.ply === f.ply); if (!row) continue;
      const prefix = `M${f.moveNumber}`;
      for (const c of buildClaimFacts({ fen: row.fen, playedUci: row.moveUci, replyUci: row.replyPv ?? (row.replyUci ? [row.replyUci] : []), bestUci: row.referencePv ?? [row.referenceUci] })) {
        claims.push({ ...c, id: `${prefix}-${c.id}`, text: `At move ${f.moveNumber}: ${c.text}` });
      }
    }
    return {
      player_color: color,
      game_result: meta?.outcome ?? null,
      critical_moments: { total: r.critical.total, found: r.critical.found.length },
      marked: r.marks.map((m) => ({ move_number: m.moveNumber, mover: m.mine ? "player" : "opponent", played: m.san,
        player_sign: m.symbol, engine_move_quality: m.quality, sign_right: m.symbolOk,
        player_eval_after: m.eval, engine_eval_after: m.engineEval, eval_right: m.evaluation.ok, eval_direction: m.evaluation.direction,
        player_better_move: m.alternative?.san ?? null, better_move_quality: m.alternative?.quality ?? null, better_move_right: m.alternative?.ok ?? null,
        engine_best_line: m.bestIsPlayed ? [] : m.bestLine, critical: m.critical })),
      missed: r.critical.missed.map((m) => ({ move_number: m.moveNumber, played: m.played, engine_best_line: m.bestLine, refutation: m.refutation })),
      habit: r.habit,
      claims,
    };
  }

  async function coach(gameId, locale) {
    findGame(gameId);
    const a = all()[gameId];
    if (!a?.submittedAt) throw new Error("not_submitted");
    if (a.coach?.status === "ok" && a.coach.locale === locale) return { coach: a.coach };
    const facts = coachFacts(gameId);
    const notes = { moments: a.marks.filter((m) => m.thought).map((m) => ({ ply: m.ply, move_number: a.result.marks.find((g) => g.ply === m.ply)?.moveNumber ?? null, thought: m.thought })), summary: a.summary };
    const llm = explain?.coachAnnotation ? await explain.coachAnnotation({ facts, notes, locale }) : { status: "unavailable", text: null };
    const value = { status: llm.status, text: llm.text ?? null, locale, explanationId: llm.explanationId ?? null };
    if (value.status === "ok") mutate((all_) => { all_[gameId].coach = value; });
    return { coach: value };
  }

  /** Submitted annotations, for the weekly plan (an annotated game counts as reviewed). */
  function submitted() {
    return Object.values(all()).filter((a) => a.submittedAt).map((a) => ({ gameId: a.gameId, at: a.submittedAt }));
  }

  return { list, view, save, parseAlternative, submit, coach, coachFacts, submitted };
}
