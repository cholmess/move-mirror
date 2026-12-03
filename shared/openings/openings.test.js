import { describe, expect, it } from "vitest";
import { classifyFamily, firstMovesKey } from "./families.js";
import { GAP_RULES, summarizeOpenings } from "./gaps.js";
import { recommendFor, repertoire } from "./recommend.js";

const line = (s) => s.split(" ");
let id = 0;
function games(color, moves, evals) {
  return evals.map((evalCp) => ({ gameId: `g${id++}`, color, sans: line(moves), evalCp, outcome: evalCp < 0 ? "loss" : "win" }));
}

describe("opening families", () => {
  it("picks the most specific prefix and ignores check marks", () => {
    expect(classifyFamily(line("e4 e5 Nf3 Nc6 Bb5+ a6"))).toBe("ruy-lopez");
    expect(classifyFamily(line("e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5"))).toBe("two-knights");
    expect(classifyFamily(line("e4 e5 Nf3 Nc6 Bc4 Bc5"))).toBe("italian");
    expect(classifyFamily(line("d4 d5 c4 c6 Nf3"))).toBe("slav");
    expect(classifyFamily(line("d4 d5 c4 Nf6"))).toBe("queens-gambit");
    expect(classifyFamily(line("d4 Nf6 Bf4 g6"))).toBe("london");
    expect(classifyFamily(line("d4 d5 Nf3 Nf6 Bf4"))).toBe("london");
    expect(classifyFamily(line("b3 e5"))).toBeNull();
  });
  it("groups by White's first move for Black and by the reply for White", () => {
    expect(firstMovesKey(line("d4 d5 c4"), "black")).toBe("1.d4");
    expect(firstMovesKey(line("e4 g6 d4"), "white")).toBe("1.e4 g6");
    expect(firstMovesKey(["e4"], "white")).toBeNull();
  });
});

describe("opening gaps", () => {
  const usual = (n, color, moves) => games(color, moves, Array.from({ length: n }, (_, i) => (i % 10 === 0 ? -300 : 20)));
  const records = [
    ...usual(60, "black", "e4 e5 Nf3 Nc6 Bc4 Bc5"),
    // 1.d4 as Black: 5 of 13 clearly worse, 4 of them in the Queen's Gambit Declined.
    ...games("black", "d4 d5 c4 e6", [-400, -200, -180, -160, 30, 10, 0, 5]),
    ...games("black", "d4 Nf6 Bf4 g6", [-250, 40, 20, 0, 10]),
    ...usual(60, "white", "e4 e5 Nf3 Nc6 Bc4 Bc5"),
    // Few games: never a gap however bad.
    ...games("white", "e4 g6 d4", [-500, -500, -500, -500]),
  ];
  const summary = summarizeOpenings(records);

  it("flags a first-move gap with its family gap underneath", () => {
    expect(summary.gaps.map((g) => `${g.color}:${g.id}`)).toEqual(["black:1.d4"]);
    const gap = summary.gaps[0];
    expect(gap).toMatchObject({ n: 13, bad: 5, level: "first" });
    expect(gap.children.map((c) => c.id)).toEqual(["queens-gambit-declined"]);
    expect(gap.badRate - gap.colorBadRate).toBeGreaterThanOrEqual(GAP_RULES.minExcess);
  });

  it("does not flag small samples or rates close to the player's usual rate", () => {
    const small = summary.groups.find((g) => g.color === "white" && g.id === "1.e4 g6");
    expect(small.n).toBe(4);
    expect(small.isGap).toBe(false);
    expect(summary.groups.find((g) => g.color === "black" && g.id === "1.e4").isGap).toBe(false);
  });

  it("clips mate scores so a single game cannot dominate the median", () => {
    const s = summarizeOpenings(games("white", "e4 e5", [-100000, 0, 0]));
    expect(s.groups.find((g) => g.id === "kings-pawn").medianEvalCp).toBe(0);
    expect(s.byColor.white.n).toBe(3);
  });
});

describe("recommendations", () => {
  it("fits the defence to the player's repertoire against 1.e4", () => {
    const gap = { color: "black", id: "1.d4", children: [] };
    expect(recommendFor(gap, { blackVsE4: "c6" })).toMatchObject({ id: "slav", basis: "repertoire", line: ["d4", "d5", "c4", "c6"] });
    expect(recommendFor(gap, { blackVsE4: "e6" }).id).toBe("queens-gambit-declined");
    expect(recommendFor(gap, { blackVsE4: "e5" })).toMatchObject({ id: "queens-gambit-declined", basis: "default" });
  });
  it("uses a child family when the first move has no rule, and falls back to the main line", () => {
    expect(recommendFor({ color: "black", id: "1.e4", children: [{ id: "scotch" }] }, {}).id).toBe("scotch-classical");
    expect(recommendFor({ color: "white", id: "1.e4 g6", children: [] }, {}).id).toBe("modern-be3");
    expect(recommendFor({ color: "white", id: "1.b3 e5", children: [] }, {})).toMatchObject({ id: "main-line", line: null });
  });
  it("reads the player's habits", () => {
    const rep = repertoire([...games("black", "e4 c6 d4", [0, 0]), ...games("black", "e4 e5", [0]), ...games("white", "d4 d5", [0])]);
    expect(rep).toMatchObject({ blackVsE4: "c6", whiteFirst: "d4" });
  });
});
