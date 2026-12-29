import { describe, expect, it } from "vitest";
import { trainingFormat } from "../coach/format.js";
import { PART_MINUTES, lessonNeeds, lessonToday, lighterDay } from "./plan.js";

const lesson = (id, over = {}) => ({ id, phase: "start", testReady: false, minutesLeft: 30, workedToday: 0, doneToday: false, ...over });
const two = (material = {}, opposition = {}) => [lesson("material", material), lesson("opposition", opposition)];

describe("the lesson of the day", () => {
  it("chooses by what the player's games show", () => {
    expect(lessonToday(two(), { games: 40, pieces: 7 })).toMatchObject({ id: "material", kind: "new", reason: "pieces", count: 7, minutes: PART_MINUTES });
    expect(lessonToday(two(), { games: 0, pieces: 0 })).toMatchObject({ id: "material", reason: "basics" });
    expect(lessonToday(two(), { games: 40, pieces: 1 })).toMatchObject({ id: "opposition", reason: "endgames" });
    // Not losing pieces: the coach says nothing about the material lesson.
    expect(lessonToday(two({}, { phase: "passed" }), { games: 40, pieces: 1 })).toBe(null);
  });
  it("finishes one lesson before the next, and starts another while the first waits", () => {
    const needs = { games: 40, pieces: 7 };
    expect(lessonToday(two({}, { phase: "practice" }), needs)).toMatchObject({ id: "opposition", kind: "continue" });
    expect(lessonToday(two({ phase: "waiting" }), needs)).toMatchObject({ id: "opposition", kind: "new" });
    expect(lessonToday(two({ phase: "waiting", testReady: true, minutesLeft: 14 }, { phase: "learn" }), needs)).toMatchObject({ id: "material", kind: "test", minutes: 14 });
    expect(lessonToday(two({ phase: "waiting" }, { phase: "passed" }), needs)).toBe(null);
  });
  it("stops after the day's part", () => {
    expect(lessonToday(two({ phase: "practice", workedToday: 4 }), { games: 0, pieces: 0 })).toMatchObject({ started: true, done: false, minutes: 6 });
    expect(lessonToday(two({ phase: "practice", workedToday: 11, doneToday: true }), { games: 0, pieces: 0 })).toMatchObject({ started: true, done: true });
    expect(lessonToday(two({ phase: "waiting", workedToday: 11, doneToday: true }), { games: 0, pieces: 0 })).toMatchObject({ id: "material", done: true });
  });
  it("counts pieces lost or missed in the last four weeks only", () => {
    const now = Date.parse("2026-12-29T00:00:00Z");
    const rows = [["a", "piece-loss"], ["a", "missed-capture"], ["b", "piece-loss"], ["a", "forcing-reply"], ["a", null]].map(([gameId, patternId]) => ({ gameId, patternId }));
    expect(lessonNeeds({ rows, games: [{ id: "a", startedAt: "2026-12-20T00:00:00Z" }, { id: "b", startedAt: "2026-10-01T00:00:00Z" }], now })).toEqual({ games: 2, pieces: 2 });
  });
  it("takes the lesson's minutes out of the cards at every level", () => {
    for (const level of [1000, 1500, 1800, 2100]) {
      const { daily } = trainingFormat(level); const light = lighterDay(daily);
      expect(light.minutes + PART_MINUTES).toBeLessThanOrEqual(daily.minutes);
      expect(light.quickCards).toBeLessThanOrEqual(daily.quickCards); expect(light.size).toBe(light.quickCards + light.maxNewStrategy);
    }
  });
  it("never makes the day longer, not even with a whole test, and always leaves a couple of cards", () => {
    for (const level of [1000, 1500, 1800, 2100]) for (const minutes of [10, 14, 18]) {
      const { daily } = trainingFormat(level); const light = lighterDay(daily, minutes);
      const perCard = (daily.minutes - daily.maxNewStrategy * 5) / daily.quickCards;
      expect(minutes + light.minutes).toBeLessThanOrEqual(daily.minutes);
      expect(light.quickCards * perCard + light.maxNewStrategy * 5).toBeLessThanOrEqual(light.minutes);
      expect(light.quickCards).toBeGreaterThanOrEqual(2);
    }
  });
});
