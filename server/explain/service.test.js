import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createExplainService, EXPLAIN_PROMPT_VERSION, normalizeRatingRange, ratingRangeAround } from "./service.mjs";
import { NO_CONCRETE_REASON } from "../../shared/coach/claims.js";

const facts = { candidateSan: "Qxb7", punish: { firstSan: "Rb8", san: ["Rb8"] }, best: { firstSan: "Nf3", san: ["Nf3"] },
  claims: [
    { id: "F1", kind: "refutation", text: "The engine's reply Rb8 attacks the queen on b7.", data: { capture: false, threat: true, pieces: ["queen"] } },
    { id: "F2", kind: "material", text: "In the engine's line Nf3, material stays level.", data: { line: "best", delta: 0, pieces: [] } },
  ] };
const claims = (...list) => JSON.stringify({ claims: list.map(([text, ids = []]) => ({ text, fact_ids: ids })) });

function fakeClient(text, usage = { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 100 }) {
  const calls = [];
  return {
    calls,
    factory: () => ({ beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: "end_turn", content: [{ type: "text", text }], usage }; } } } }),
  };
}

describe("explain service", () => {
  it("sends a Sonnet 5.5 request with fallbacks, low effort and the rating in the user message", async () => {
    const fake = fakeClient(claims(["Rb8 attacks the queen on b7.", ["F1"]], ["Nf3 keeps the queen safe.", ["F2"]]));
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: fake.factory });
    const out = await svc.explain({ facts, locale: "en", kind: "refutation", ratingRange: [1600, 1900] });
    const req = fake.calls[0];
    expect(EXPLAIN_PROMPT_VERSION).toBe("grounded-explain-v4");
    expect(req.model).toBe(process.env.MOVE_MIRROR_LLM_MODEL ?? "claude-sonnet-5-5");
    expect(req.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(req.fallbacks).toBe("default");
    expect(req.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(req.messages[0].content).toContain('"claim_facts":[{"id":"F1"');
    expect(req.messages[0].content).not.toContain('"recapturable"');
    expect(req.thinking).toBeUndefined();
    expect(req.tool_choice).toBeUndefined();
    expect(req.system).not.toMatch(/\d{4}/);
    expect(req.messages[0].content).toContain("Player rating range: 1600-1900");
    expect(out).toMatchObject({ status: "ok", text: "Rb8 attacks the queen on b7. Nf3 keeps the queen safe." });
    expect(out.usage).toEqual({ inputTokens: 1000, outputTokens: 60 });
  });

  it("keys the cache by rating range", async () => {
    const fake = fakeClient(claims(["Rb8 attacks the queen on b7.", ["F1"]]));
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
    const json = (feedback) => JSON.stringify({ considered_opponent: false, saw_punishing_reply: false, candidates_named: 1, had_plan: true, claims: [{ text: feedback, fact_ids: [] }] });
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

  it("rejects a claim the facts do not support, retries once with the reason, and keeps the retry when it is grounded", async () => {
    const answers = [
      claims(["Qxb7 wins a pawn but Rb8 traps your queen.", ["F2"]]),
      claims(["Rb8 attacks the queen on b7.", ["F1"]], ["Before taking, look at every attack on your queen.", []]),
    ];
    const calls = [];
    const factory = () => ({ beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: "end_turn", content: [{ type: "text", text: answers[calls.length - 1] }], usage: { input_tokens: 100, output_tokens: 10 } }; } } } });
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: factory });
    const out = await svc.explain({ facts, locale: "en", kind: "refutation" });
    expect(calls).toHaveLength(2);
    expect(calls[1].messages[0].content).toContain("unsupported_material");
    expect(out).toMatchObject({ status: "ok", text: "Rb8 attacks the queen on b7. Before taking, look at every attack on your queen." });
    expect(out.usage).toEqual({ inputTokens: 200, outputTokens: 20 });
  });

  it("rejects an answer whose claims cite facts that do not exist or stay unsupported after the retry", async () => {
    const fake = fakeClient(claims(["Your king is exposed after Qxb7.", ["F9"]]));
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: fake.factory });
    expect(await svc.explain({ facts, locale: "en", kind: "refutation" })).toMatchObject({ status: "rejected", reason: "unknown_fact", text: null });
    expect(fake.calls).toHaveLength(2);
  });
  it("says so when the engine line shows no concrete reason, and rejects a concrete reason no fact supports", async () => {
    const withFlag = (flag, list) => JSON.stringify({ concrete_reason: flag, claims: list.map(([text, ids = []]) => ({ text, fact_ids: ids })) });
    const none = fakeClient(withFlag(false, [["In the engine's line Nf3, material stays level.", ["F2"]]]));
    const svc = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: none.factory });
    const out = await svc.explain({ facts, locale: "es", kind: "game-review" });
    expect(out.status).toBe("ok");
    expect(out.concreteReason).toBe(false);
    expect(out.text.endsWith(NO_CONCRETE_REASON.es)).toBe(true);
    expect(none.calls[0].system).toContain('"concrete_reason"');

    const answers = [withFlag(true, [["Nf3 is better.", ["F2"]]]), withFlag(true, [["Rb8 attacks the queen on b7.", ["F1"]]])];
    const calls = [];
    const factory = () => ({ beta: { messages: { create: async (req) => { calls.push(req); return { model: req.model, stop_reason: "end_turn", content: [{ type: "text", text: answers[calls.length - 1] }], usage: { input_tokens: 1, output_tokens: 1 } }; } } } });
    const svc2 = createExplainService({ cacheFile: path.join(mkdtempSync(path.join(tmpdir(), "mm-ex-")), "c.json"), enabled: true, clientFactory: factory });
    const fixed = await svc2.explain({ facts, locale: "en", kind: "refutation" });
    expect(calls).toHaveLength(2);
    expect(calls[1].messages[0].content).toContain("unsupported_concrete_reason");
    expect(fixed).toMatchObject({ status: "ok", concreteReason: true, text: "Rb8 attacks the queen on b7." });
  });
});
