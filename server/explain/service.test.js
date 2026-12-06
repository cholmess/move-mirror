import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createExplainService, EXPLAIN_PROMPT_VERSION, normalizeRatingRange, ratingRangeAround } from "./service.mjs";

const facts = { candidateSan: "Qxb7", punish: { firstSan: "Rb8", san: ["Rb8"] }, best: { firstSan: "Nf3", san: ["Nf3"] } };

function fakeClient(text, usage = { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 100 }) {
  const calls = [];
  return {
    calls,
    factory: () => ({ beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: "end_turn", content: [{ type: "text", text }], usage }; } } } }),
  };
}

describe("explain service", () => {
  it("sends a Sonnet 5.5 request with fallbacks, low effort and the rating in the user message", async () => {
    const fake = fakeClient("Rb8 attacks the queen on b7. Nf3 keeps the queen safe.");
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: fake.factory });
    const out = await svc.explain({ facts, locale: "en", kind: "refutation", ratingRange: [1600, 1900] });
    const req = fake.calls[0];
    expect(EXPLAIN_PROMPT_VERSION).toBe("grounded-explain-v2");
    expect(req.model).toBe(process.env.MOVE_MIRROR_LLM_MODEL ?? "claude-sonnet-5-5");
    expect(req.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(req.fallbacks).toBe("default");
    expect(req.output_config).toEqual({ effort: "low" });
    expect(req.thinking).toBeUndefined();
    expect(req.tool_choice).toBeUndefined();
    expect(req.system).not.toMatch(/\d{4}/);
    expect(req.messages[0].content).toContain("Player rating range: 1600-1900");
    expect(out.status).toBe("ok");
    expect(out.usage).toEqual({ inputTokens: 1000, outputTokens: 60 });
  });

  it("keys the cache by rating range", async () => {
    const fake = fakeClient("Rb8 attacks the queen on b7.");
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: fake.factory });
    const first = await svc.explain({ facts, locale: "en", kind: "refutation", ratingRange: [1000, 1300] });
    expect(first.status).toBe("ok");
    expect((await svc.explain({ facts, locale: "en", kind: "refutation", ratingRange: [1000, 1300] })).cached).toBe(true);
    await svc.explain({ facts, locale: "en", kind: "refutation", ratingRange: [1800, 2100] });
    expect(fake.calls).toHaveLength(2);
  });

  it("normalizes rating ranges", () => {
    expect(normalizeRatingRange(null)).toEqual([1200, 1500]);
    expect(normalizeRatingRange([2000, 1000])).toEqual([1200, 1500]);
    expect(ratingRangeAround(1420)).toEqual([1250, 1550]);
    expect(ratingRangeAround("x")).toEqual([1200, 1500]);
  });

  it("coaches the player's own analysis with structured output and rejects unverified moves", async () => {
    const json = (feedback) => JSON.stringify({ considered_opponent: false, saw_punishing_reply: false, candidates_named: 1, had_plan: true, feedback });
    const fake = fakeClient(json("You thought about Qxb7, good. You missed Rb8."));
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: fake.factory });
    const out = await svc.coachThinking({ facts, thought: "I take on b7", candidates: ["Qxb7"], locale: "en", ratingRange: [1200, 1500] });
    const req = fake.calls[0];
    expect(req.output_config.format.type).toBe("json_schema");
    expect(req.output_config.effort).toBe("low");
    expect(req.fallbacks).toBe("default");
    expect(req.messages[0].content).toContain("<player_analysis>\nI take on b7\n</player_analysis>");
    expect(out).toMatchObject({ status: "ok", assessment: { sawPunishingReply: false, candidatesNamed: 1, hadPlan: true } });
    expect(svc.cachedThinking({ facts, thought: "I take on b7", candidates: ["Qxb7"], locale: "en", ratingRange: [1200, 1500] })).toMatchObject({ cached: true });
    const bad = fakeClient(json("Better was Bc4."));
    const svc2 = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: bad.factory });
    expect(await svc2.coachThinking({ facts, thought: "x", candidates: [], locale: "en" })).toMatchObject({ status: "rejected", text: null });
  });
});
