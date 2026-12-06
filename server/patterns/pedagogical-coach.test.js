import { describe, expect, it, vi } from "vitest";
import { fallbackPedagogy, PEDAGOGY_JSON_SCHEMA } from "../../shared/patterns/pedagogy.js";
import { createClaudePedagogicalCoach } from "./pedagogical-coach.mjs";

function fakeClient(response) {
  const create = vi.fn(async () => response);
  return { create, factory: () => ({ beta: { messages: { create } } }) };
}

describe("Claude pedagogical coach adapter", () => {
  it("is off when disabled", async () => {
    const coach = createClaudePedagogicalCoach({ enabled: false, model: "m" });
    expect(coach.status()).toMatchObject({ configured: false, provider: "anthropic" });
    await expect(coach.generate({ facts: [] })).rejects.toThrow("coach_llm_unavailable");
  });

  it("makes one structured request without game ids and returns usage", async () => {
    const output = fallbackPedagogy({ intervention: "search", evidenceIds: ["a", "b"] });
    output.alternativeHypotheses = [...output.alternativeHypotheses, ...output.alternativeHypotheses, ...output.alternativeHypotheses];
    const { create, factory } = fakeClient({ model: "claude-x", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(output) }], usage: { input_tokens: 10, output_tokens: 20 } });
    const coach = createClaudePedagogicalCoach({ enabled: true, model: "claude-x", clientFactory: factory });
    const result = await coach.generate({ facts: [{ evidenceId: "a", gameId: "secret-game" }, { evidenceId: "b" }] });
    expect(create).toHaveBeenCalledTimes(1);
    const [body] = create.mock.calls[0];
    expect(body).toMatchObject({ model: "claude-x", output_config: { effort: "low", format: { type: "json_schema" } } });
    expect(JSON.stringify(body.output_config.format.schema)).not.toContain("maxItems");
    expect(JSON.stringify(PEDAGOGY_JSON_SCHEMA)).toContain("maxItems");
    expect(body.messages[0].content).not.toContain("secret-game");
    expect(result.output.alternativeHypotheses.length).toBeLessThanOrEqual(2);
    expect(result.meta).toMatchObject({ provider: "anthropic", model: "claude-x", usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } });
  });

  it("writes in the player's language for their rating range, not a fixed 1350 in Spanish", async () => {
    const output = fallbackPedagogy({ intervention: "search", evidenceIds: ["a", "b"] });
    const { create, factory } = fakeClient({ model: "claude-x", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(output) }], usage: {} });
    const coach = createClaudePedagogicalCoach({ enabled: true, model: "claude-x", clientFactory: factory });
    await coach.generate({ facts: [{ evidenceId: "a" }] }, { locale: "de", ratingRange: [1950, 2250] });
    const [body] = create.mock.calls[0];
    expect(body.system).not.toContain("1350");
    expect(JSON.parse(body.messages[0].content)).toMatchObject({ language: "Deutsch", playerRatingRange: [1950, 2250] });
    await coach.generate({ facts: [{ evidenceId: "a" }] });
    expect(JSON.parse(create.mock.calls[1][0].messages[0].content)).toMatchObject({ language: "español", playerRatingRange: [1200, 1500] });
  });

  it("fails on refusal or bad JSON so the caller falls back to rules", async () => {
    const refused = createClaudePedagogicalCoach({ enabled: true, model: "m", clientFactory: fakeClient({ stop_reason: "refusal", content: [], usage: {} }).factory });
    await expect(refused.generate({ facts: [] })).rejects.toThrow("coach_llm_refused");
    const bad = createClaudePedagogicalCoach({ enabled: true, model: "m", clientFactory: fakeClient({ stop_reason: "end_turn", content: [{ type: "text", text: "{" }], usage: {} }).factory });
    await expect(bad.generate({ facts: [] })).rejects.toThrow("coach_llm_invalid_json");
  });
});
