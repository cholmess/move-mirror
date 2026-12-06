import { describe, expect, it } from "vitest";
import { LEVEL_RULES, deepStrategicFor, gameLevel, lossThresholdFor, playerLevel, puzzleTarget, ratingPlatform, toLevel } from "./level.js";
import { LOSS_THRESHOLD } from "../patterns/catalog.js";

const game = (site, rating, startedAt = "2026-11-01T10:00:00Z") => ({
  metadata: { site }, timing: { startedAt },
  players: { white: { rating }, black: { rating: 1500 }, playerResolution: { playerColor: "white" } },
});

describe("player level", () => {
  it("puts Chess.com, Lichess and over-the-board ratings on one scale", () => {
    expect(ratingPlatform(game("Chess.com", 1500))).toBe("chess_com");
    expect(ratingPlatform(game("https://lichess.org/abc", 1500))).toBe("lichess");
    expect(ratingPlatform(game(null, 1500))).toBe("otb");
    expect(toLevel(2250, "lichess")).toBe(2000);
    expect(toLevel(2000, "chess_com")).toBe(2000);
    expect(toLevel(null, "otb")).toBeNull();
    expect(gameLevel(game("https://lichess.org/abc", 2250))).toBe(2000);
    expect(gameLevel({ players: { playerResolution: { playerColor: null } } })).toBeNull();
  });

  it("uses the typed rating first, otherwise the median of the last rated games", () => {
    const games = [2000, 2100, 1300, 2050, null].map((level, i) => ({ startedAt: `2026-11-0${i + 1}`, level }));
    expect(playerLevel(games, 1700)).toBe(1700);
    expect(playerLevel(games)).toBe(2025);
    expect(playerLevel([])).toBeNull();
    const many = Array.from({ length: 15 }, (_, i) => ({ startedAt: `2026-10-${String(i + 10).padStart(2, "0")}`, level: i < 5 ? 1200 : 2000 }));
    expect(playerLevel(many)).toBe(2000); // only the last 10 count
  });

  it("calibrates errors, engine depth and puzzles to the level", () => {
    expect(lossThresholdFor(null)).toBe(LOSS_THRESHOLD);
    expect(lossThresholdFor(1350)).toBe(LOSS_THRESHOLD);
    expect(lossThresholdFor(1800)).toBe(LEVEL_RULES.strongLossCp);
    expect(deepStrategicFor(1850)).toBe(false);
    expect(deepStrategicFor(2100)).toBe(true);
    expect(puzzleTarget(2100)).toBe(2350);
    expect(puzzleTarget(null)).toBeNull();
  });
});
