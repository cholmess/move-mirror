import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { createExamService } from "./service.mjs";

function memoryStore() {
  let state = { cards: {}, sessions: [], log: [] };
  return { read: () => state, mutate: (fn) => { const s = structuredClone(state); const out = fn(s); state = s; return out; } };
}

/** A legal "puzzle": a few opening moves, then `plies` more legal moves as setup + solution. */
function makePuzzle(id, rating, plies, themes, offset = 0) {
  const chess = new Chess();
  const opening = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "d2d3", "f8c5"].slice(0, 4 + (offset % 3) * 2);
  for (const u of opening) chess.move({ from: u.slice(0, 2), to: u.slice(2, 4) });
  const fen = chess.fen(); const moves = [];
  for (let i = 0; i < plies + 1; i++) {
    const legal = chess.moves({ verbose: true }).filter((m) => !m.captured);
    const m = legal[(i * 7 + offset) % legal.length];
    chess.move(m); moves.push(m.lan);
  }
  return { id, fen, moves, rating, themes };
}

function bank() {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(makePuzzle(`t${i}`, 2150, 5, [["fork", "pin", "mateIn3", "skewer"][i % 4]], i));
  for (let i = 0; i < 2; i++) rows.push(makePuzzle(`e${i}`, 2150, 3, ["endgame", "rookEndgame"], i));
  rows.push(makePuzzle("d0", 2150, 1, ["defensiveMove"], 1));
  return rows;
}

/** Fake engine: the first legal move; the score (side to move) comes from `scoreFor`. */
function engine(scoreFor) {
  return async (fen, { multiPv }) => {
    const legal = new Chess(fen).moves({ verbose: true });
    const lines = [{ firstMoveUci: legal[0].lan, pvUci: [legal[0].lan], score: { cp: scoreFor(fen, 0) } }];
    if (multiPv > 1 && legal[1]) lines.push({ firstMoveUci: legal[1].lan, pvUci: [legal[1].lan], score: { cp: scoreFor(fen, 1) } });
    return { lines };
  };
}

async function solveTactics(svc, id, count) {
  let view = svc.view(id);
  for (let n = 0; n < count; n++) {
    view = svc.open(id);
    const raw = rawItem(svc, id, view.current);
    let status = "continue";
    while (status === "continue") {
      const r = await svc.move(id, raw.solution[rawStep(svc, id, raw.index) * 2]);
      status = r.status; view = r.exam;
    }
    expect(status).toBe("passed");
  }
  return view;
}
let storeRef = null;
const rawItem = (svc, id, index) => storeRef.read().exam.sessions.find((s) => s.id === id).items[index];
const rawStep = (svc, id, index) => rawItem(svc, id, index).step;

describe("level exam service", () => {
  it("builds an 1800 exam, grades puzzles step by step and plays the defence out", async () => {
    const store = memoryStore(); storeRef = store;
    // The defence holds at -50 at the start with one good move; later the defender stays at 0.
    let wrongMove = false;
    const scoreFor = (fen, rank) => (wrongMove ? (wrongMove = false, 500) : rank === 0 ? -50 : -400);
    let t = Date.parse("2026-12-11T10:00:00Z");
    const svc = createExamService({ store, puzzleRows: bank, playerLevel: () => 1650, analyse: engine(scoreFor), now: () => t, seed: () => 5 });
    const o = svc.overview();
    expect(o.recommended).toBe(1800);
    const exam = await svc.start(1800);
    expect(exam.items.map((i) => i.kind)).toEqual([...Array(8).fill("tactic"), "endgame", "defense"]);
    // Nothing that gives the answer away before the item is done.
    expect(exam.items[0].solutionSan).toBeUndefined();
    expect(exam.items[0].themes).toBeUndefined();
    await expect(svc.move(exam.id, "e2e4")).rejects.toThrow("item_not_open");

    // A wrong move fails a tactic; the solution is shown afterwards.
    svc.open(exam.id);
    const first = rawItem(svc, exam.id, 0);
    const legal = new Chess(svc.view(exam.id).items[0].fen).moves({ verbose: true }).map((m) => m.lan).find((u) => u !== first.solution[0]);
    wrongMove = true; // the first search is the position after the played move, from the opponent's side
    const wrong = await svc.move(exam.id, legal);
    expect(wrong.status).toBe("failed");
    expect(wrong.exam.items[0].solutionSan.length).toBe(first.solution.length);
    expect(wrong.exam.outcome).toBe(null);

    await solveTactics(svc, exam.id, 8); // 7 tactics + the endgame
    // Defence: 10 moves, playing the engine's choice each time.
    let view = svc.open(exam.id);
    expect(view.items[9]).toMatchObject({ kind: "defense", target: 10 });
    for (let n = 0; n < 10 && !view.finishedAt; n++) {
      const legalNow = new Chess(view.items[9].fen).moves({ verbose: true })[0].lan;
      const r = await svc.move(exam.id, legalNow);
      view = r.exam;
    }
    expect(view.outcome).toBe("passed");
    expect(view.items[9].result).toBe("passed");
    expect(svc.overview().graduated).toBe(1800);
  });

  it("fails the exam on a collapse in the defence, then cools the level down", async () => {
    const store = memoryStore(); storeRef = store;
    let collapse = false;
    // After the player's move the engine (side to move = attacker) sees +600 once `collapse` is on.
    const scoreFor = (fen, rank) => (collapse ? 600 : rank === 0 ? -50 : -400);
    let t = Date.parse("2026-12-11T10:00:00Z");
    const svc = createExamService({ store, puzzleRows: bank, playerLevel: () => 1650, analyse: engine(scoreFor), now: () => t, seed: () => 5 });
    const exam = await svc.start(1800);
    await solveTactics(svc, exam.id, 9);
    let view = svc.open(exam.id);
    collapse = true;
    const r = await svc.move(exam.id, new Chess(view.items[9].fen).moves({ verbose: true })[0].lan);
    expect(r.status).toBe("failed");
    expect(r.exam.outcome).toBe("failed");
    expect(r.exam.items[9]).toMatchObject({ reason: "collapsed", floor: -150 });
    expect(r.exam.items[9].heldBySan).toBeTruthy();
    await expect(svc.start(1800)).rejects.toThrow("cooldown");
    t += 4 * 86_400_000;
    expect(svc.overview().levels.find((l) => l.level === 1800).cooldownUntil).toBe(null);
  });

  it("counts a puzzle as missed when its clock runs out, and abandoning as a failed attempt", async () => {
    const store = memoryStore(); storeRef = store;
    let t = Date.parse("2026-12-11T10:00:00Z");
    const svc = createExamService({ store, puzzleRows: bank, playerLevel: () => 1650, analyse: engine(() => -50), now: () => t, seed: () => 5 });
    const exam = await svc.start(1800);
    svc.open(exam.id);
    t += 10 * 60_000;
    const view = svc.view(exam.id);
    expect(view.items[0]).toMatchObject({ result: "failed", reason: "timeout" });
    await expect(svc.start(1600)).rejects.toThrow("exam_in_progress");
    expect(svc.abandon(exam.id).outcome).toBe("failed");
    expect(svc.overview().levels.find((l) => l.level === 1800).status).toBe("failed");
  });

  it("needs the engine and a puzzle bank", async () => {
    const store = memoryStore();
    await expect(createExamService({ store, puzzleRows: bank }).start(1800)).rejects.toThrow("engine_unavailable");
    await expect(createExamService({ store, puzzleRows: () => [], analyse: engine(() => 0) }).start(1800)).rejects.toThrow("no_puzzles");
  });

  /** A started exam whose engine answers are controlled by the test, and a legal move that is not the solution. */
  async function openPuzzle() {
    const store = memoryStore(); storeRef = store;
    const ctl = { t: Date.parse("2026-12-11T10:00:00Z"), analyse: engine((fen, rank) => (rank === 0 ? -50 : -400)) };
    const svc = createExamService({ store, puzzleRows: bank, playerLevel: () => 1650, analyse: (...a) => ctl.analyse(...a), now: () => ctl.t, seed: () => 5 });
    const { id } = await svc.start(1800); svc.open(id);
    const raw = rawItem(svc, id, 0);
    const other = new Chess(svc.view(id).items[0].fen).moves({ verbose: true }).map((m) => m.lan).find((u) => u !== raw.solution[0]);
    return { svc, id, ctl, raw, other };
  }

  it("accepts a different move the engine finds just as good, and ends the puzzle there", async () => {
    const { svc, id, other } = await openPuzzle();
    const r = await svc.move(id, other);
    expect(r.status).toBe("passed");
    expect(r.exam.items[0]).toMatchObject({ result: "passed", reason: "alternative" });
    expect(r.exam.items[0].playedSan).toBeTruthy();
    expect(r.exam.tacticFails).toBe(0);
  });

  it("keeps the puzzle open, with its time back, when the engine cannot check the move", async () => {
    const { svc, id, ctl, raw, other } = await openPuzzle();
    ctl.t += 10_000;
    ctl.analyse = async () => { ctl.t += 60_000; throw new Error("queue_full"); };
    const r = await svc.move(id, other);
    expect(r.status).toBe("unverified");
    expect(r.exam.items[0].result).toBe(null);
    expect(ctl.t - Date.parse(r.exam.items[0].servedAt)).toBe(10_000);
    expect(["continue", "passed"]).toContain((await svc.move(id, raw.solution[0])).status);
  });

  it("does not run the clock out or take a second move while the engine checks one", async () => {
    const { svc, id, ctl, raw, other } = await openPuzzle();
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const answer = ctl.analyse;
    ctl.analyse = async (...a) => { await gate; return answer(...a); };
    const pending = svc.move(id, other);
    ctl.t += raw.limitMs + 10_000;
    expect(svc.view(id).items[0].result).toBe(null);
    await expect(svc.move(id, raw.solution[0])).rejects.toThrow("move_in_progress");
    release();
    expect((await pending).status).toBe("passed");
  });

  it("keeps an exam abandoned while the engine checks as failed", async () => {
    const { svc, id, ctl, other } = await openPuzzle();
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const answer = ctl.analyse;
    ctl.analyse = async (...a) => { await gate; return answer(...a); };
    const pending = svc.move(id, other);
    svc.abandon(id); release();
    const r = await pending;
    expect(r.exam.outcome).toBe("failed");
    expect(r.exam.items[0].result).toBe(null);
  });
});
