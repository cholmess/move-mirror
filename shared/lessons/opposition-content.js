/**
 * The teaching part of the opposition lesson: positions, model lines and questions. Texts live in the "lessons"
 * locale files under the same step ids. opposition.test.js checks every line against the exact solver: no move in a
 * model line changes the result, and `also` lists every other move that would have kept it.
 */
export const LEARN_STEPS = Object.freeze([
  { id: "keySquares", kind: "squares", fen: "7k/8/8/8/3P4/8/8/K7 w - - 0 1", squares: ["c6", "d6", "e6"] },
  { id: "opposition", kind: "question", fen: "8/3k4/8/3K4/3P4/8/8/8 b - - 0 1", options: ["white", "black"], answer: "white", squares: ["d6"] },
  {
    id: "attack", kind: "line", fen: "8/3k4/8/8/3PK3/8/8/8 w - - 0 1", result: "win",
    moves: ["e4d5", "d7e7", "d5c6", "e7d8", "c6d6", "d8c8", "d6e7", "c8c7", "d4d5", "c7b7", "d5d6", "b7c8", "d6d7", "c8b7", "d7d8q"],
    asks: { 0: { also: [] }, 2: { also: ["d5c5", "d5e5"] } },
    // Moves played when each comment appears; it stays until the next one.
    notes: [0, 1, 2, 3, 5, 7, 15],
  },
  {
    id: "defend", kind: "line", fen: "8/3k4/3P4/4K3/8/8/8/8 b - - 0 1", result: "draw",
    moves: ["d7d8", "e5e6", "d8e8", "d6d7", "e8d8", "e6d6"],
    asks: { 0: { also: [] }, 2: { also: [] } },
    notes: [0, 1, 2, 3, 5, 6],
  },
  { id: "contrastTurn", kind: "contrast", fen: "8/3k4/8/3K4/3P4/8/8/8 w - - 0 1", result: "draw", moves: ["d5e5", "d7e7", "d4d5", "e7d7", "d5d6", "d7d8", "e5e6", "d8e8", "d6d7", "e8d8", "e6d6"] },
  { id: "contrastTempo", kind: "contrast", fen: "8/3k4/8/3K4/8/3P4/8/8 w - - 0 1", result: "win", moves: ["d3d4", "d7e7", "d5c6", "e7d8", "c6d6", "d8c8", "d6e7", "c8c7", "d4d5", "c7b7", "d5d6"] },
  { id: "contrastRook", kind: "contrast", fen: "8/k7/8/K7/P7/8/8/8 b - - 0 1", result: "draw", moves: ["a7b7", "a5b5", "b7a7", "a4a5", "a7b7", "a5a6", "b7a7", "b5a5", "a7a8", "a5b6", "a8b8", "a6a7", "b8a8", "b6a6"] },
  { id: "summary", kind: "summary" },
]);

/** The position the three contrasts are compared with. */
export const CONTRAST_BASE = "8/3k4/8/3K4/3P4/8/8/8 b - - 0 1";
