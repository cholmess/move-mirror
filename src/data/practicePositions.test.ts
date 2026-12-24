import { describe, expect, it } from "vitest";
import { positionKey } from "@shared/positions/seen.js";
import { practicePositions } from "./practicePositions";
import es from "../i18n/locales/es/practice.json";

describe("attack and plan positions", () => {
  it("are distinct, named, and start with the player to move", () => {
    expect(new Set(practicePositions.map((p) => positionKey(p.fen))).size).toBe(practicePositions.length);
    for (const p of practicePositions) {
      expect(p.fen.split(" ")[1]).toBe(p.color[0]);
      expect(es).toHaveProperty(p.id);
    }
  });
});
