import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { createAnnotationService } from "./service.mjs";

// 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6?? 4.Qxf7#. The player has Black.
const MOVES = ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"];
function fenAt(n) { const c = new Chess(); for (const u of MOVES.slice(0, n)) c.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); return c.fen(); }
const BEFORE_NF6 = fenAt(5);
const AFTER_NF6 = fenAt(6);

const game = { id: "g1", chess: { startingFen: new Chess().fen(), movesUci: MOVES }, players: { playerResolution: { playerColor: "black" } } };
const meta = { id: "g1", startedAt: "2026-12-09T10:00:00Z", outcome: "loss", color: "black", opponent: "rival", control: "10+0", rating: 1500 };
const row = { gameId: "g1", ply: 6, moveNumber: 3, fen: BEFORE_NF6, moveUci: "g8f6", patternId: "forcing-reply", loss: 2000,
  referenceUci: "g7g6", referencePv: ["g7g6", "h5f3", "g8f6"], replyUci: "h5f7", replyPv: ["h5f7"] };
const otherRows = [{ gameId: "g1", ply: 2, moveNumber: 1, fen: fenAt(1), moveUci: "e7e5", patternId: null, loss: 0 }];

function memoryStore() {
  let state = { cards: {}, sessions: [], log: [], reviews: {}, plans: {} };
  return { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
}

/** Fake engine: before 3...Nf6, g6 holds (0.0); after Nf6, Qxf7 mates; elsewhere the first legal move at 0. */
async function analyse(fen) {
  if (fen === BEFORE_NF6) return { lines: [{ firstMoveUci: "g7g6", pvUci: ["g7g6", "h5f3", "g8f6"], score: { cp: 0 } }] };
  if (fen === AFTER_NF6) return { lines: [{ firstMoveUci: "h5f7", pvUci: ["h5f7"], score: { mate: 1 } }] };
  const m = new Chess(fen).moves({ verbose: true })[0];
  return { lines: [{ firstMoveUci: m.lan, pvUci: [m.lan], score: { cp: 0 } }] };
}

function service(extra = {}) {
  const store = memoryStore();
  const svc = createAnnotationService({ store, patterns: { personalGames: () => [game], decisionRows: () => [...otherRows, row] }, games: () => [meta], analyse,
    now: () => Date.parse("2026-12-10T12:00:00Z"), ...extra });
  return { store, svc };
}

describe("annotation service", () => {
  it("hides the engine until the annotation is handed in, then corrects the reasoning and queues the miss", async () => {
    const calls = [];
    const explain = { coachAnnotation: async (args) => { calls.push(args); return { status: "ok", text: "Buen trabajo.", explanationId: "x" }; } };
    const { store, svc } = service({ explain });
    const v = svc.view("g1");
    expect(v.plies).toHaveLength(7);
    expect(v.plies[5]).toMatchObject({ ply: 6, san: "Nf6", color: "black", moveNumber: 3 });
    expect(v.result).toBeUndefined();

    // Spanish piece letters work for the better move; an illegal one is refused.
    expect(svc.parseAlternative("g1", 6, "g6").san).toBe("g6");
    expect(() => svc.save("g1", { marks: [{ ply: 6, alternativeText: "Dxh9" }] })).toThrow("invalid_alternative");

    const draft = svc.save("g1", { marks: [{ ply: 5, eval: "equal", thought: "Me ataca f7." }, { ply: 6, symbol: "!", eval: "better", thought: "Desarrollo y ataco la dama." }], summary: "Perdí por f7." });
    expect(draft.marks).toHaveLength(2);
    expect(draft.result).toBeUndefined();
    await expect(svc.submit("g1", { marks: [{ ply: 6 }] })).rejects.toThrow("too_few_marks");

    const done = await svc.submit("g1", {});
    const r = done.result;
    expect(r.critical).toMatchObject({ total: 1 });
    expect(r.critical.found[0]).toMatchObject({ ply: 6, played: "Nf6", fixed: false, bestLine: ["g6", "Qf3", "Nf6"], refutation: ["Qxf7#"] });
    const nf6 = r.marks.find((m) => m.ply === 6);
    expect(nf6).toMatchObject({ mine: true, quality: "blunder", symbolOk: false, engineEval: "losing" });
    expect(nf6.evaluation).toMatchObject({ ok: false, direction: "optimistic" });
    expect(r.queued).toBeGreaterThan(0);
    // Queued from tomorrow.
    const queued = Object.values(store.read().cards).filter((c) => c.fromAnnotation === "g1");
    expect(queued.length).toBe(r.queued);
    expect(queued.every((c) => c.state.due === "2026-12-11T12:00:00.000Z")).toBe(true);
    expect(() => svc.save("g1", { marks: [] })).toThrow("already_submitted");
    expect(svc.submitted()).toEqual([{ gameId: "g1", at: "2026-12-10T12:00:00.000Z" }]);

    const coach = await svc.coach("g1", "es");
    expect(coach.coach).toMatchObject({ status: "ok", text: "Buen trabajo." });
    expect(calls[0].facts.missed).toEqual([]);
    expect(calls[0].facts.marked[1]).toMatchObject({ played: "Nf6", player_sign: "!", eval_direction: "optimistic" });
    expect(calls[0].facts.claims.length).toBeGreaterThan(0);
    expect(calls[0].facts.claims.every((c) => c.id.startsWith("M3-"))).toBe(true);
    expect(calls[0].notes.summary).toBe("Perdí por f7.");
  });

  it("reports a missed critical moment and counts a good better move", async () => {
    const { svc } = service();
    const done = await svc.submit("g1", { marks: [{ ply: 1, symbol: "!", eval: "equal" }, { ply: 2, eval: "equal", alternativeText: "c5" }] });
    expect(done.result.critical.missed[0]).toMatchObject({ ply: 6, played: "Nf6" });
    expect(done.result.habit).toBe("find_turning_points");
    expect(done.result.marks[1].alternative).toMatchObject({ san: "c5", ok: true });
  });

  it("needs the engine and an analysed game", async () => {
    const noEngine = service({ analyse: null }).svc;
    await expect(noEngine.submit("g1", { marks: [{ ply: 1 }, { ply: 2 }] })).rejects.toThrow("engine_unavailable");
    const notAnalysed = createAnnotationService({ store: memoryStore(), patterns: { personalGames: () => [game], decisionRows: () => [] }, games: () => [meta], analyse });
    await expect(notAnalysed.submit("g1", { marks: [{ ply: 1 }, { ply: 2 }] })).rejects.toThrow("not_analysed");
  });
});
