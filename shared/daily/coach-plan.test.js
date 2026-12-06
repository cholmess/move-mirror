import { describe, expect, it } from "vitest";
import { buildFacts } from "./explain.js";
import { namedCandidates, normalizeSpokenSquares, readThought, thinkingStats, verifyThinkingFeedback } from "./thinking.js";
import { buildWeeklyPlan, focusProgress, pickFocus } from "./plan.js";

// After 1.e4 e5 2.Nc3 Nf6, White plays 3.Qh5?? and Black takes the queen with 3...Nxh5.
const FEN = "rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3";
const FACTS = buildFacts({ fen: FEN, candidateUci: "d1h5", punishUci: ["f6h5"], bestUci: ["g1f3", "b8c6"] });

describe("own analysis (think aloud)", () => {
  it("turns dictated squares into algebraic ones without touching ordinary words", () => {
    expect(normalizeSpokenSquares("el caballo de efe seis va a hache cinco")).toBe("el caballo de f6 va a h5");
    expect(normalizeSpokenSquares("the knight on eff three")).toBe("the knight on f3");
    expect(normalizeSpokenSquares("Springer auf ef drei")).toBe("Springer auf f3");
    expect(normalizeSpokenSquares("de la dama")).toBe("de la dama");
  });

  it("finds legal candidates in English, Spanish and German piece letters", () => {
    expect(namedCandidates("Pensé en Dh5 y en Cf3", FEN)).toEqual(["Qh5", "Nf3"]);
    expect(namedCandidates("Sf3 oder Lc4", FEN)).toEqual(["Nf3", "Bc4"]);
    expect(namedCandidates("Qh5 looks fun, Qxf7 is not legal", FEN)).toEqual(["Qh5"]);
  });

  it("notices when the player saw the punishing reply or at least looked at the opponent", () => {
    expect(readThought("Quería atacar f7 con Dh5", FACTS, FEN)).toMatchObject({ mentionsOpponent: false, sawReply: false, candidates: ["Qh5"] });
    expect(readThought("Dh5 pero el caballo puede comer en hache cinco", FACTS, FEN)).toMatchObject({ mentionsOpponent: true, sawReply: true });
    expect(readThought("I checked his threats first, then Qh5", FACTS, FEN)).toMatchObject({ mentionsOpponent: true, sawReply: false });
    expect(readThought("Nxh5 was possible but I missed it", FACTS, FEN).sawReply).toBe(true);
  });

  it("does not count negated mentions", () => {
    expect(readThought("Jugué Dh5, no miré qué podía comer el caballo de efe seis", FACTS, FEN)).toMatchObject({ mentionsOpponent: false, sawReply: false });
    expect(readThought("No consideré al rival", FACTS, FEN).mentionsOpponent).toBe(false);
    expect(readThought("I didn't check his threats", FACTS, FEN).mentionsOpponent).toBe(false);
    expect(readThought("I didn’t see Nxh5", FACTS, FEN).sawReply).toBe(false);
    expect(readThought("Ich habe nicht an den Gegner gedacht", FACTS, FEN).mentionsOpponent).toBe(false);
    expect(readThought("No quería cambiar damas, pero vi que el rival amenazaba h5", FACTS, FEN)).toMatchObject({ mentionsOpponent: true, sawReply: true });
  });

  it("accepts coach feedback only with verified moves or the player's own legal candidates", () => {
    expect(verifyThinkingFeedback("Pensaste en Nf3 y en Qh5, bien. Faltó mirar Nxh5.", FACTS, ["Nf3", "Qh5"]).ok).toBe(true);
    expect(verifyThinkingFeedback("Mejor era Bc4.", FACTS, []).ok).toBe(false);
    expect(verifyThinkingFeedback("Mejor era Bc4.", FACTS, ["Bc4"]).ok).toBe(true);
  });

  it("summarises how the player thinks", () => {
    const stats = thinkingStats([
      { source: "voice", read: { mentionsOpponent: true, sawReply: true, candidates: ["Qh5", "Nf3"] } },
      { source: "text", read: { mentionsOpponent: false, sawReply: false, candidates: [] } },
      { source: "text", read: { mentionsOpponent: false, sawReply: null, candidates: ["Nf3"] } },
    ]);
    expect(stats).toEqual({ analyses: 3, voice: 1, consideredOpponentPct: 33, sawReplyPct: 50, avgCandidates: 1 });
  });
});

describe("weekly coach plan", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const day = 86_400_000;
  // 35 days of games: 10 decisions each; piece-loss errors drop from 2 per game to 0 in the last week.
  const games = []; const rows = [];
  for (let d = 34; d >= 0; d--) {
    const id = `g${d}`; games.push({ id, startedAt: new Date(now - d * day).toISOString() });
    for (let i = 0; i < 10; i++) rows.push({ gameId: id, patternId: i < (d > 7 ? 2 : 0) ? "piece-loss" : i === 9 && d % 3 === 0 ? "missed-capture" : null });
  }
  const ids = ["piece-loss", "missed-capture", "missed-mate"];

  it("picks the pattern with the most errors in the last four weeks", () => {
    expect(pickFocus({ rows, games, patternIds: ids, now })).toMatchObject({ patternId: "piece-loss" });
    expect(pickFocus({ rows: [], games, patternIds: ids, now })).toBeNull();
  });

  it("says the focus is improving only with enough decisions on both sides", () => {
    const p = focusProgress({ rows, games, patternId: "piece-loss", now });
    expect(p.recent.per100).toBe(0);
    expect(p.baseline.per100).toBe(20);
    expect(p.verdict).toBe("better");
    expect(p.history).toHaveLength(6);
    const clean = rows.map(r => ({ ...r, patternId: null }));
    expect(focusProgress({ rows: clean, games, patternId: "piece-loss", now }).verdict).toBe("same");
    const thin = focusProgress({ rows: rows.filter(r => r.gameId === "g0" || r.gameId === "g10"), games, patternId: "piece-loss", now });
    expect(thin.verdict).toBe("not_enough");
  });

  it("keeps a locked focus for the week and counts commitments", () => {
    const log = [
      { kind: "answer", at: "2026-12-01T10:00:00Z", patternId: "missed-capture", correct: true },
      { kind: "answer", at: "2026-12-02T10:00:00Z", patternId: "missed-capture", correct: false },
      { kind: "answer", at: "2026-11-20T10:00:00Z", patternId: "missed-capture", correct: true },
    ];
    const reviews = { g1: { completedAt: "2026-12-05T10:00:00Z", answers: { 0: { at: "2026-12-05T10:00:00Z", thought: "Qh5", thoughtSource: "voice", read: null, thoughtRead: null } } } };
    const plan = buildWeeklyPlan({ rows, games, log, reviews, patternIds: ids, locked: { patternId: "missed-capture", setAt: "2026-11-30T08:00:00Z" }, now });
    expect(plan.focus.patternId).toBe("missed-capture");
    expect(plan.commitments.trainingDays).toEqual({ done: 2, target: 5 });
    expect(plan.commitments.focusDrills).toEqual({ done: 2, correct: 1 });
    expect(plan.commitments.analyses).toEqual({ done: 1, target: 3 });
  });
});
