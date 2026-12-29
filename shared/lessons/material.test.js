import { readFileSync } from "node:fs";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { LEARN_STEPS } from "./material-content.js";
import { FAMILIES, NONE, factsFor, howLeft, leftBehind, materialKey, passTurnFen, threatened, toMove, whyLoose } from "./material.js";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const bank = read("./material-positions.json");
const step = (id) => LEARN_STEPS.find((s) => s.id === id);
const legal = (fen) => new Chess(fen).moves({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ""}`);

describe("material lesson: position bank", () => {
  it("has enough different positions of each idea, with something to find and with nothing", () => {
    for (const f of FAMILIES) {
      const rows = bank.filter((p) => p.family === f);
      expect(rows.filter((p) => p.answer === NONE).length, f).toBeGreaterThanOrEqual(15);
      expect(rows.filter((p) => p.answer !== NONE).length, f).toBeGreaterThanOrEqual(15);
    }
    expect(new Set(bank.map((p) => materialKey(p.fen))).size).toBe(bank.length);
  });

  it("a position is the same one mirrored or with colours swapped, and another one with the other side to move", () => {
    const fen = "4k3/8/3p4/8/8/2N5/8/4K3 w - - 0 1"; const key = materialKey(fen);
    expect(materialKey("4k3/8/2n5/8/8/3P4/8/4K3 b - - 5 20")).toBe(key);
    expect(materialKey("3k4/8/4p3/8/8/5N2/8/3K4 w - - 0 1")).toBe(key);
    expect(materialKey(fen.replace(" w ", " b "))).not.toBe(key);
  });

  it("every answer is what the board says, and no other piece would do", () => {
    for (const p of bank) {
      const facts = factsFor(p.family, p.fen, p.idea);
      expect(facts.squares, p.fen).toEqual(p.answer === NONE ? [] : [p.answer]);
      expect(facts.clean).toBe(true);
    }
  });

  it("the stored moves are legal, a right one always exists and the best one is never called wrong", () => {
    for (const p of bank) {
      const moves = legal(p.fen); const bad = Object.keys(p.bad);
      expect(bad.every((u) => moves.includes(u)), p.fen).toBe(true);
      expect(p.bad[p.best]).toBeUndefined(); expect(moves).toContain(p.best);
      for (const [u, reply] of Object.entries(p.bad)) if (reply) { const c = new Chess(p.fen); c.move(toMove(u)); expect(() => c.move(toMove(reply))).not.toThrow(); }
      if (p.family === "leave") expect(Boolean(p.bad[p.idea]), p.fen).toBe(p.answer !== NONE);
      if (p.family === "take" && p.answer !== NONE) expect(p.best.slice(2, 4)).toBe(p.answer);
    }
  });
});

describe("material lesson: what it teaches", () => {
  const unguarded = (fen, color) => { const c = new Chess(fen); return c.board().flat().filter((p) => p && p.color === color && !["p", "k"].includes(p.type) && !c.attackers(p.square, color).length).map((p) => p.square).sort(); };

  it("the loose pieces are the ones nobody defends", () => {
    expect(unguarded(step("loose").fen, "w")).toEqual(step("loose").squares);
  });
  it("capturing with two attackers against one pawn loses a point", () => {
    const c = new Chess(step("count").fen);
    expect(c.attackers("d5", "w").sort()).toEqual(["c3", "d1"]); expect(c.attackers("d5", "b")).toEqual(["e6"]);
    for (const m of ["Nxd5", "exd5", "Rxd5"]) c.move(m);
    expect(c.attackers("d5", "b")).toEqual([]);
  });
  it("in the example a threat stands exactly when the text says so", () => {
    const s = step("threat"); const c = new Chess(s.fen); const danger = [threatened(c.fen()).squares];
    for (const [i, u] of s.moves.entries()) { c.move(toMove(u)); if (i % 2) danger.push(threatened(c.fen())?.squares ?? null); }
    expect(danger.slice(0, 3)).toEqual([["b5"], ["a4"], []]);
    const second = new Chess(s.fen); for (const u of s.moves.slice(0, 2)) second.move(toMove(u));
    // The only square for the bishop, and the other moves accepted at the first question.
    expect(leftBehind(second.fen(), "a4b3").squares).toEqual([]);
    for (const u of s.asks[0].also) expect(leftBehind(s.fen, u).squares, u).toEqual([]);
  });
  it("moving the knight leaves the bishop behind, and only the bishop", () => {
    const s = step("leave"); expect(leftBehind(s.fen, s.idea).squares).toEqual(s.squares);
    expect(howLeft(s.fen, s.idea, "d4")).toBe("left_guard"); expect(threatened(s.fen).squares).toEqual([]);
    const c = new Chess(s.fen); c.move(toMove(s.idea)); expect(whyLoose(c.fen(), "d4").reason).toBe("unguarded");
  });
  it("the three contrasts differ in what the text says", () => {
    const [guarded, pawn, pinned] = ["contrastGuarded", "contrastPawn", "contrastPinned"].map(step);
    const back = (s) => { const c = new Chess(s.fen); c.move(toMove(s.moves[0])); return c.moves({ verbose: true }).filter((m) => m.to === "e5").map((m) => m.from); };
    expect(back(guarded)).toEqual(["e2"]); expect(threatened(passTurnFen(guarded.fen)).squares).not.toContain("e5");
    expect(whyLoose(pawn.fen, "e5").reason).toBe("cheaper");
    expect(back(pinned)).toEqual([]);
    for (const s of [guarded, pawn, pinned]) { const c = new Chess(s.fen); for (const u of s.moves) c.move(toMove(u)); }
  });
  it("every comment and question has its text", () => {
    for (const lang of ["es", "en", "de"]) {
      const { steps } = read(`../../src/i18n/locales/${lang}/lessons.json`).material;
      for (const s of LEARN_STEPS) {
        expect(steps[s.id]?.title, `${lang} ${s.id}`).toBeTruthy();
        if (s.notes) { expect(steps[s.id].notes).toHaveLength(s.notes.length); expect(Object.keys(steps[s.id].wrong)).toEqual(Object.keys(s.asks)); }
        if (s.kind === "question") expect(Object.keys(steps[s.id].options)).toEqual(s.options);
      }
    }
  });
});
