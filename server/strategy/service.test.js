import { describe, expect, it } from "vitest";
import { createStrategyService } from "./service.mjs";
import { cardFromStrategyRow } from "../../shared/daily/cards.js";

const MIDDLE = "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 14";
const quiet = Array.from({ length: 70 }, (_, i) => ({ gameId: `q${i % 7}`, ply: 20 + i, moveNumber: 14, fen: MIDDLE, moveUci: "c1g5", referenceUci: "c1g5", loss: 0, patternId: null }));
const errs = Array.from({ length: 4 }, (_, i) => ({ gameId: `g${i}`, ply: 27, moveNumber: 14, fen: MIDDLE, moveUci: "g2g4", referenceUci: "c1g5", referencePv: ["c1g5", "h7h6"], loss: 90, patternId: null }));

describe("strategy service", () => {
  it("summarises themes with examples, drills and grounded explanations", async () => {
    const calls = [];
    const explain = { explainStrategy: async (args) => { calls.push(args); return { status: "ok", text: "Bg5 pins." }; } };
    const svc = createStrategyService({ patterns: { decisionRows: () => [...quiet, ...errs] }, explain });
    const s = svc.summary();
    expect(s.focus).toBe("king-safety");
    const theme = s.themes.find(t => t.id === "king-safety");
    expect(theme.examples[0]).toMatchObject({ playedSan: "g4", bestLine: ["Bg5", "h6"], color: "white" });
    expect(theme.examples[0].facts.shelter).toEqual({ played: 2, best: 3 });
    const drills = svc.drillRows();
    expect(drills).toHaveLength(4);
    expect(cardFromStrategyRow(drills[0])).toMatchObject({ kind: "find-move", strategyTheme: "king-safety", allowEngineAlternatives: true });
    const out = await svc.explainExample("g0", 27, "es");
    expect(out.llm.status).toBe("ok");
    expect(calls[0].facts).toMatchObject({ theme: "king-safety", playedSan: "g4", bestSan: "Bg5" });
    await expect(svc.explainExample("nope", 1, "es")).rejects.toThrow("example_not_found");
  });
});
