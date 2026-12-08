/**
 * Opening recommender: finds the openings where the player usually comes out clearly worse and suggests what to study.
 *
 * Per game it needs one number: the engine evaluation, from the player's side, before their 13th move. That position is
 * one of the decisions the pattern analysis already evaluates, so the request is normally an engine-cache hit.
 * Results are kept per game (keyed by engine signature, fingerprint and colour) in `openings/state.json`.
 * This domain only reads games and pattern rows; it never writes pattern, transfer or validation evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { Chess } from "chess.js";
import { hash } from "../../shared/patterns/detect.js";
import { OPENINGS_VERSION, classifyFamily } from "../../shared/openings/families.js";
import { GAP_RULES, summarizeOpenings } from "../../shared/openings/gaps.js";
import { recommendFor, repertoire } from "../../shared/openings/recommend.js";

/** Opening mistakes worth drilling: the player's own moves up to move OPENING_PRACTICE_MAX_MOVE that lost this much. */
export const OPENING_PRACTICE = { maxMove: 12, minLossCp: 100, maxPositionsPerGap: 12 };
const SAN_PLIES = 16;

export function createOpeningsStore(root) {
  const file = path.join(root, "state.json");
  const initial = () => ({ version: OPENINGS_VERSION, evals: {}, job: { status: "idle", completed: 0, total: 0, error: null }, updatedAt: null });
  let state = null;
  function read() {
    if (!state) {
      try { state = { ...initial(), ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { state = initial(); }
      if (["running", "queued"].includes(state.job.status)) state.job.status = "interrupted";
    }
    return state;
  }
  function write(next) {
    fs.mkdirSync(root, { recursive: true });
    next.updatedAt = new Date().toISOString();
    fs.writeFileSync(file + ".tmp", JSON.stringify(next)); fs.renameSync(file + ".tmp", file);
    state = next;
  }
  function mutate(fn) { const s = structuredClone(read()); const out = fn(s); write(s); return out; }
  return { read, mutate };
}

/**
 * The player's (index+1)-th decision of a game: { fen, moveUci, sans } where sans are the first SAN_PLIES moves.
 * Replays only the opening, and is memoised by fingerprint because summaries are polled while games are evaluated.
 */
const openingCache = new Map();
function openingOf(game, index) {
  const cacheKey = `${game.fingerprint}|${game.players.playerResolution.playerColor}|${index}`;
  if (openingCache.has(cacheKey)) return openingCache.get(cacheKey);
  const chess = new Chess(game.chess.startingFen);
  const user = game.players.playerResolution.playerColor === "white" ? "w" : "b";
  const sans = []; let decision = null; let own = 0;
  for (const uci of game.chess.movesUci) {
    if (decision && sans.length >= SAN_PLIES) break;
    const fen = chess.fen();
    if (chess.turn() === user && own++ === index) decision = { fen, moveUci: uci };
    let move = null;
    try { move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { move = null; }
    if (!move) break;
    if (sans.length < SAN_PLIES) sans.push(move.san);
  }
  const value = { decision, sans };
  if (openingCache.size > 20_000) openingCache.clear();
  openingCache.set(cacheKey, value);
  return value;
}

function sansOf(game) {
  return openingOf(game, GAP_RULES.decisionIndex).sans;
}

function outcomeOf(game) {
  const color = game.players.playerResolution.playerColor, r = game.chess.result;
  if (r === "1/2-1/2") return "draw";
  if (r !== "1-0" && r !== "0-1") return null;
  return (r === "1-0") === (color === "white") ? "win" : "loss";
}

export function createOpeningsService({ store, patterns, evaluate, analyzerSignature, now = () => new Date().toISOString() }) {
  let task = null, controller = null;
  const signature = () => analyzerSignature() ?? null;
  const key = (game, sig) => hash([OPENINGS_VERSION, sig, game.fingerprint, game.players.playerResolution.playerColor]);

  /** Games long enough to reach the player's 13th move, with the decision whose evaluation we need. */
  function candidates(sig) {
    return patterns.personalGames().flatMap((game) => {
      const { decision } = openingOf(game, GAP_RULES.decisionIndex);
      return decision && outcomeOf(game) ? [{ game, decision, key: key(game, sig) }] : [];
    });
  }

  function records() {
    const sig = signature() ?? store.read().lastSignature ?? null;
    if (!sig) return [];
    const evals = store.read().evals;
    return candidates(sig).flatMap(({ game, key: k }) => {
      const row = evals[k];
      if (!row || !Number.isFinite(row.evalCp)) return [];
      return [{ gameId: game.id, color: game.players.playerResolution.playerColor, sans: sansOf(game), evalCp: row.evalCp,
        outcome: outcomeOf(game), playedAt: game.timing.startedAt ?? game.timing.endedAt ?? null, url: game.metadata?.url ?? null }];
    });
  }

  /** Own opening decisions that lost material value, from games in a gap. Drawn from the pattern analysis rows. */
  function practiceRows(gapGameIds) {
    const ids = new Set(gapGameIds);
    return patterns.decisionRows()
      .filter((r) => ids.has(r.gameId) && r.moveNumber <= OPENING_PRACTICE.maxMove && Number.isFinite(r.loss) && r.loss >= OPENING_PRACTICE.minLossCp && !r.unclear
        && r.referenceUci && r.referenceUci !== r.moveUci)
      .sort((a, b) => b.loss - a.loss);
  }

  function summary() {
    const recs = records();
    const result = summarizeOpenings(recs);
    const rep = repertoire(recs);
    const byId = new Map(recs.map((r) => [r.gameId, r]));
    const gaps = result.gaps.map((gap) => {
      const practice = practiceRows(gap.gameIds).slice(0, OPENING_PRACTICE.maxPositionsPerGap);
      return {
        color: gap.color, level: gap.level, id: gap.id, n: gap.n, bad: gap.bad, badRate: gap.badRate, colorBadRate: gap.colorBadRate,
        medianEvalCp: gap.medianEvalCp, scorePct: gap.scorePct,
        children: gap.children.map((c) => ({ id: c.id, n: c.n, bad: c.bad, badRate: c.badRate, medianEvalCp: c.medianEvalCp })),
        recommendation: recommendFor(gap, rep),
        examples: gap.badGameIds.map((id) => byId.get(id)).filter(Boolean)
          .sort((a, b) => a.evalCp - b.evalCp).slice(0, 5)
          .map((r) => ({ gameId: r.gameId, evalCp: Math.max(-GAP_RULES.evalClipCp, r.evalCp), playedAt: r.playedAt, url: r.url, outcome: r.outcome })),
        practicePositions: practice.length,
      };
    });
    const groups = result.groups.filter((g) => g.n >= 3).map((g) => ({ color: g.color, level: g.level, id: g.id, n: g.n, bad: g.bad,
      badRate: g.badRate, medianEvalCp: g.medianEvalCp, scorePct: g.scorePct, isGap: g.isGap, parentKey: g.parentKey }));
    const state = store.read();
    const eligible = signature() ? candidates(signature()).length : null;
    return { version: OPENINGS_VERSION, rules: GAP_RULES, job: state.job, updatedAt: state.updatedAt, eligibleGames: eligible,
      evaluatedGames: recs.length, byColor: result.byColor, repertoire: rep, gaps, groups };
  }

  /** Decisions to add as daily drill cards: opening mistakes from the games of every current gap. */
  function drillRows() {
    const recs = records();
    const result = summarizeOpenings(recs);
    return result.gaps.flatMap((gap) => practiceRows(gap.gameIds).slice(0, OPENING_PRACTICE.maxPositionsPerGap)
      .map((row) => ({ ...row, openingId: gap.id, openingColor: gap.color })));
  }

  async function run() {
    const sig = signature();
    if (!sig) { store.mutate((s) => { s.job = { ...s.job, status: "failed", error: "engine_unavailable" }; }); return; }
    controller = new AbortController();
    const all = candidates(sig);
    const known = store.read().evals;
    const missing = all.filter((c) => !known[c.key]);
    store.mutate((s) => { s.lastSignature = sig; s.job = { status: "running", completed: all.length - missing.length, total: all.length, error: null }; });
    try {
      for (const { decision, key: k, game } of missing) {
        if (controller.signal.aborted) throw new Error("cancelled");
        const result = await evaluate({ fen: decision.fen, moveUci: decision.moveUci }, controller.signal, { priority: "low" });
        if (signature() !== sig) throw new Error("engine_changed");
        const numeric = result?.verified && result.best?.score ? result.best.score.numeric : null;
        store.mutate((s) => {
          // Unverified results are not stored, so they are retried on the next run.
          if (Number.isFinite(numeric)) s.evals[k] = { gameId: game.id, evalCp: numeric, familyId: classifyFamily(sansOf(game)), at: now() };
          s.job.completed++;
        });
      }
      const retained = new Set(all.map((c) => c.key));
      store.mutate((s) => {
        s.evals = Object.fromEntries(Object.entries(s.evals).filter(([k]) => retained.has(k)));
        s.job.status = "completed"; s.job.error = null;
      });
    } catch (error) {
      store.mutate((s) => { s.job.status = controller.signal.aborted ? "cancelled" : "failed";
        s.job.error = ["engine_changed", "cancelled"].includes(error.message) ? error.message : "analysis_failed"; });
    }
  }

  /** Evaluates games that have no stored result yet. Safe to call often; only one run at a time. */
  function update() {
    if (task) return task;
    task = run().catch(() => {}).finally(() => { task = null; controller = null; });
    return task;
  }
  function needsUpdate() {
    const sig = signature();
    if (!sig) return false;
    const evals = store.read().evals;
    return candidates(sig).some((c) => !evals[c.key]);
  }
  function cancel() { controller?.abort(); }

  return { summary, drillRows, update, needsUpdate, cancel, running: () => Boolean(task) };
}
