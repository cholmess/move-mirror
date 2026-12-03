import { describe, expect, it } from "vitest";
import { localizeSan, localizeScoresheetRows, minutesToPgnTimeControl, pgnTimeControlToMinutes, scoresheetRows } from "./scoresheet";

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

describe("piece letters per language", () => {
  it("uses Spanish and German letters and leaves English and pawn moves alone", () => {
    expect(localizeSan("Nf3", "es")).toBe("Cf3");
    expect(localizeSan("Bxe5+", "es")).toBe("Axe5+");
    expect(localizeSan("Kg1", "es")).toBe("Rg1");
    expect(localizeSan("Rxd8#", "es")).toBe("Txd8#");
    expect(localizeSan("exd8=Q+", "es")).toBe("exd8=D+");
    expect(localizeSan("O-O-O", "es")).toBe("O-O-O");
    expect(localizeSan("Nf3", "de")).toBe("Sf3");
    expect(localizeSan("Qh5", "de")).toBe("Dh5");
    expect(localizeSan("Nf3", "en")).toBe("Nf3");
  });

  it("keeps the ply of each cell", () => {
    expect(localizeScoresheetRows(scoresheetRows(START, ["e4", "e5", "Nf3"]), "es")[1]).toEqual({ number: 2, white: { san: "Cf3", ply: 3 }, black: null });
  });
});
