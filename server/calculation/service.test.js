import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { createCalcService } from "./service.mjs";

// White to move after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4.
const ITALIAN = "r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
const OTHER = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";

function memoryStore() {
  let state = { cards: {}, sessions: [], log: [], reviews: {}, plans: {} };
  return { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
}

/** Fake engine: at the root, Nxd4 best (+0.6), Nxe5 (+0.2), O-O (0). Elsewhere the first legal move, scored 0. */
async function analyse(fen, { multiPv }) {
  if (fen === ITALIAN) {
    const lines = [
      { firstMoveUci: "f3d4", pvUci: ["f3d4", "e5d4", "c2c3"], score: { cp: 60 } },
      { firstMoveUci: "f3e5", pvUci: ["f3e5", "d8g5", "e5f7"], score: { cp: 20 } },
      { firstMoveUci: "e1g1", pvUci: ["e1g1", "d4f3"], score: { cp: 0 } },
    ];
    return { lines: lines.slice(0, multiPv) };
  }
  // After Nxe5: Qg5 best, Qe7 just as good, d6 clearly worse.
  if (fen.startsWith("r1bqkbnr/pppp1ppp/8/4N3/2BnP3")) {
    return { lines: [["d8g5", 0], ["d8e7", -20], ["d7d6", -90]].slice(0, multiPv).map(([uci, cp]) => ({ firstMoveUci: uci, pvUci: [uci], score: { cp } })) };
  }
  const m = new Chess(fen).moves({ verbose: true })[0];
  return { lines: [{ firstMoveUci: m.lan, pvUci: [m.lan], score: { cp: 0 } }] };
}

const rows = [
  { gameId: "g1", fen: ITALIAN, moveUci: "e1g1", moveNumber: 4, patternId: "piece-loss", loss: 400, referencePv: ["f3d4", "e5d4", "c2c3"] },
  { gameId: "g2", fen: OTHER, moveUci: "f8c5", moveNumber: 2, patternId: "piece-loss", loss: 300, referencePv: ["g8f6", "f3e5", "d7d6"] },
];

describe("calc service", () => {
  it("builds a session from own mistakes, grades a written tree and counts the week", async () => {
    const store = memoryStore();
    const calls = [];
    const explain = { coachCalc: async (args) => { calls.push(args); return { status: "ok", text: "Buen árbol.", explanationId: "x" }; } };
    const svc = createCalcService({ store, patterns: { decisionRows: () => rows }, analyse, explain });
    const s = svc.start();
    expect(s.positions).toHaveLength(2);
    expect(s.positions[0]).toMatchObject({ source: "own", fen: ITALIAN, color: "white" });
    // The played move is not revealed before the tree is handed in.
    expect(s.positions[0].playedSan).toBeUndefined();

    expect(svc.parse(s.id, 0, "Cxe5 Dg5").san).toEqual(["Nxe5", "Qg5"]);
    await expect(svc.submit(s.id, 0, { lines: [{ text: "Cxe5 Dh9" }] })).rejects.toThrow("invalid_line");
    await expect(svc.submit(s.id, 0, { lines: [] })).rejects.toThrow("no_lines");

    const graded = await svc.submit(s.id, 0, { lines: [{ text: "Cxe5 Dg5 Axf7+", eval: "winning" }, { text: "0-0 Cxf3+ Dxf3", eval: "equal" }], chosenUci: "f3e5", note: "Me preocupa Dg5" });
    const p = graded.positions[0];
    expect(p.chosenSan).toBe("Nxe5");
    expect(p.playedSan).toBe("O-O");
    expect(p.result.grade.checks.defence).toMatchObject({ ok: true, replySan: "Qg5" });
    expect(p.result.grade.checks.decision.ok).toBe(true);
    expect(p.result.engineTree[0].san.slice(0, 2)).toEqual(["Nxd4", "exd4"]);
    expect(graded.current).toBe(1);
    expect(svc.week().done).toBe(0);

    await svc.submit(s.id, 1, { lines: [{ text: "Cf6", eval: "equal" }] });
    const done = svc.view(s.id);
    expect(done.finishedAt).not.toBeNull();
    expect(svc.week()).toMatchObject({ done: 1, target: 2, today: true });
    expect(svc.overview().history[0]).toMatchObject({ graded: 2, finished: true });

    const coach = await svc.coach(s.id, 0, "es");
    expect(coach.coach).toMatchObject({ status: "ok", text: "Buen árbol." });
    expect(calls[0].facts).toMatchObject({ chosen: "Nxe5", strongest_reply: "Qg5" });
    expect(calls[0].note).toBe("Me preocupa Dg5");
    expect(calls[0].facts.claims.length).toBeGreaterThan(0);

    // Used positions are not offered again.
    expect(() => svc.start()).toThrow("no_positions");
  });

  it("accepts a reply as good as the engine's, also one outside its list, and rejects a worse one", async () => {
    const grade = async (text, engine = analyse) => {
      const svc = createCalcService({ store: memoryStore(), patterns: { decisionRows: () => rows }, analyse: engine });
      const s = svc.start();
      const out = await svc.submit(s.id, 0, { lines: [{ text, eval: "equal" }], chosenUci: "f3e5" });
      return out.positions[0].result.grade.checks.defence;
    };
    expect(await grade("Nxe5 Qe7")).toMatchObject({ ok: true, replySan: "Qg5", seenSan: ["Qe7"], equalSan: ["Qe7"] });
    expect(await grade("Nxe5 d6")).toMatchObject({ ok: false, replySan: "Qg5", seenSan: [], equalSan: ["Qe7"] });
    // The listed replies are all equal, so there may be more: the player's own is then scored by itself.
    const flat = (fen, o) => analyse(fen, { ...o, multiPv: Math.min(o.multiPv, 2) });
    expect(await grade("Nxe5 Nc6", flat)).toMatchObject({ ok: true, seenSan: ["Nc6"] });
  });

  it("needs the engine", () => {
    const svc = createCalcService({ store: memoryStore(), patterns: { decisionRows: () => rows }, analyse: null });
    expect(() => svc.start()).toThrow("engine_unavailable");
    expect(svc.overview().engine).toBe(false);
  });

  it("takes the sessions a week from the player's level when it is known", () => {
    const store = { data: {}, read() { return this.data; }, mutate(fn) { return fn(this.data); } };
    const patterns = { decisionRows: () => [], personalGames: () => [] };
    expect(createCalcService({ store, patterns, weeklyTarget: () => 3 }).week().target).toBe(3);
    expect(createCalcService({ store, patterns, weeklyTarget: () => null }).week().target).toBe(2);
    expect(createCalcService({ store, patterns, weeklyTarget: () => { throw new Error("x"); } }).week().target).toBe(2);
  });
});
