/**
 * The teaching part of the material-safety lesson. Texts live in the "lessons" locale files under
 * `material.steps`. material.test.js checks the board facts behind each step.
 */
export const LESSON_RULES = Object.freeze({
  id: "material", version: "material-lesson-v1",
  minutes: Object.freeze({ step: 1, exercise: 1.5 }),
});

const PLACE = "r5k1/5ppp/1pn1b3/4N3/7B/6P1/4RK1P/8 b - - 0 1";
export const LEARN_STEPS = Object.freeze([
  { id: "loose", kind: "squares", fen: "5rk1/pbq1bppp/1pn5/8/2B1N3/5N2/PP1Q1PPP/5RK1 w - - 0 1", squares: ["c4", "e4"] },
  { id: "count", kind: "question", fen: "4rnk1/ppp2ppp/4p3/3p4/8/2N4P/PPP2PP1/3R2K1 w - - 0 1", options: ["gain", "lose"], answer: "lose", squares: ["d5"] },
  {
    id: "threat", kind: "line", fen: "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4", last: "a7a6",
    moves: ["b5a4", "b7b5", "a4b3", "c6a5", "e1g1", "a5b3", "a2b3"],
    // Every other move that keeps the bishop or trades it, checked with Stockfish (under 1.5 pawns worse).
    asks: { 0: { also: ["b5c6", "b5c4", "b5e2", "b5f1", "b5d3"] }, 2: { also: [] } },
    notes: [0, 1, 2, 3, 4, 5, 7],
  },
  { id: "leave", kind: "squares", fen: "5rk1/ppq2ppp/2n1pn2/8/3B4/5N2/PPP1QPPP/5RK1 w - - 0 1", idea: "f3e5", squares: ["d4"] },
  { id: "contrastGuarded", kind: "contrast", fen: PLACE, options: ["safe", "falls"], answer: "safe", moves: ["c6e5", "e2e5"] },
  { id: "contrastPawn", kind: "contrast", fen: "r5k1/6pp/1pn1bp2/4N3/7B/6P1/4RK1P/8 b - - 0 1", options: ["safe", "falls"], answer: "falls", moves: ["f6e5"] },
  { id: "contrastPinned", kind: "contrast", fen: "6k1/5ppp/1pn1b3/4N3/7B/6P1/r3RK1P/8 b - - 0 1", options: ["safe", "falls"], answer: "falls", moves: ["c6e5", "e2a2", "e6a2"] },
  { id: "summary", kind: "summary" },
]);
