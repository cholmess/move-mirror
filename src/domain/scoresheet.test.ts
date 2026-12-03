import { describe, expect, it } from "vitest";
import { minutesToPgnTimeControl, pgnTimeControlToMinutes, scoresheetRows } from "./scoresheet";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("scoresheet rows", () => {
  it("pairs white and black moves", () => {
    expect(scoresheetRows(START, ["e4", "e5", "Nf3"])).toEqual([
      { number: 1, white: { san: "e4", ply: 1 }, black: { san: "e5", ply: 2 } },
      { number: 2, white: { san: "Nf3", ply: 3 }, black: null },
    ]);
  });

  it("starts with an empty white cell when black moves first", () => {
    const rows = scoresheetRows("8/8/8/8/8/8/4k3/4K3 b - - 0 30", ["Kd2", "Kf1"]);
    expect(rows[0]).toEqual({ number: 30, white: null, black: { san: "Kd2", ply: 1 } });
    expect(rows[1]).toEqual({ number: 31, white: { san: "Kf1", ply: 2 }, black: null });
  });
});

describe("time controls in minutes", () => {
  it("converts what players type into PGN seconds and back", () => {
    expect(minutesToPgnTimeControl("90+30")).toBe("5400+30");
    expect(minutesToPgnTimeControl(" 60 ")).toBe("3600+0");
    expect(minutesToPgnTimeControl("abc")).toBeNull();
    expect(pgnTimeControlToMinutes("5400+30")).toBe("90+30");
    expect(pgnTimeControlToMinutes("90+5")).toBeNull();
  });
});
