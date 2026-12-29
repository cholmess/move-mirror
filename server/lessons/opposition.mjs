/** King and pawn against king, as a lesson: say win or draw, then play it out. Results come from the exact solver. */
import { Chess } from "chess.js";
import { probe, readKpk } from "../../shared/lessons/kpk.js";
import { CONTRAST_BASE, LEARN_STEPS } from "../../shared/lessons/opposition-content.js";
import { FAMILIES, LESSON_RULES, hintIdea, keySquares, lessonKey, opponentMove, pickPosition, playMove, resultReason } from "../../shared/lessons/opposition.js";

const toMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const colorName = (c) => (c === "w" ? "white" : "black");

/** Positions of the teaching part count as already met. */
const TAUGHT = [CONTRAST_BASE, ...LEARN_STEPS.flatMap((s) => {
  if (!s.moves) return s.fen ? [s.fen] : [];
  const c = new Chess(s.fen); return [s.fen, ...s.moves.map((u) => { c.move(toMove(u)); return c.fen(); })];
})];

const ownMoves = (i) => { let n = 0; const first = new Chess(i.startFen).turn(); i.moves.forEach((_, k) => { if ((k % 2 === 0) === (first === i.learner)) n++; }); return n; };
const lastMoveOf = (i) => { const u = i.moves.at(-1); return u ? { from: u.slice(0, 2), to: u.slice(2, 4) } : null; };
const sans = (i) => { const c = new Chess(i.startFen); return i.moves.map((u) => c.move(toMove(u)).san); };
const needsAnswer = (i) => i.help !== "full" && !i.answer;

/** Four steps: where to look, the squares, the idea, the move. */
function hintDto(i) {
  const h = i.result ? null : hintIdea(i.fen);
  return { hintSquares: i.hint >= 2 ? keySquares(i.fen) : [], idea: h && i.hint >= 3 ? h.idea : null, arrow: h && i.hint >= 4 ? { from: h.uci.slice(0, 2), to: h.uci.slice(2, 4) } : null };
}

export const oppositionLesson = {
  id: LESSON_RULES.id, rules: LESSON_RULES, ideas: Object.keys(FAMILIES), learnSteps: LEARN_STEPS.length,
  practice: [
    { family: "attack", help: "full", turn: "first" }, { family: "hold", help: "full", turn: "first" },
    { family: "attack", help: "ask" }, { family: "rook", help: "ask" }, { family: "hold", help: "ask" },
    { family: "hold", help: "none" }, { family: "attack", help: "none" }, { family: "rook", help: "none" },
  ],

  pick(specs, { items, random }) {
    const used = new Set([...TAUGHT, ...items.flatMap((i) => i.history)].map(lessonKey).filter(Boolean)); const pawns = new Set();
    return specs.map((spec) => {
      const { fen, pawn, repeated } = pickPosition(spec.family, { used, pawns, random, turn: spec.turn ?? "any", colors: spec.help === "none" });
      used.add(lessonKey(fen)); pawns.add(pawn);
      const { strong } = readKpk(fen); const target = FAMILIES[spec.family];
      const learner = target === "win" ? strong : strong === "w" ? "b" : "w";
      // When the opponent moves first, the position after that move is the one the player meets.
      if (new Chess(fen).turn() !== learner) { const c = new Chess(fen); c.move(toMove(opponentMove(fen, [fen]))); used.add(lessonKey(c.fen())); }
      return { target, strong, learner, startFen: fen, fen, moves: [], history: [fen], ...(repeated && spec.measure ? { repeated } : {}) };
    });
  },

  needsAnswer,
  validAnswer: (v) => ["win", "draw"].includes(v),
  isRight: (i, v) => probe(i.startFen, i.strong).result === v,

  prepare(i) {
    if (i.moves.length || needsAnswer(i) || new Chess(i.fen).turn() === i.learner) return;
    const uci = opponentMove(i.fen, i.history); const c = new Chess(i.fen); c.move(toMove(uci));
    i.fen = c.fen(); i.moves.push(uci); i.history.push(i.fen);
  },

  play(i, uci) {
    const played = playMove({ fen: i.fen, uci, history: i.history, target: i.target });
    if (played.mistake) return { mistake: { fen: i.fen, ...played.mistake } };
    const moves = [...i.moves, uci, ...(played.replyUci ? [played.replyUci] : [])];
    const held = i.target === "draw" && ownMoves({ ...i, moves }) >= LESSON_RULES.holdMoves;
    return { changes: { moves, fen: played.fen, history: [...i.history, played.fen] }, done: played.done ?? (held ? "held" : null) };
  },

  maxHint: (i) => (needsAnswer(i) ? 0 : LESSON_RULES.maxHint),

  show: (i) => ({ strong: colorName(i.strong), fen: i.fen, turn: colorName(new Chess(i.fen).turn()), lastMove: lastMoveOf(i), movesSan: sans(i), orientation: "white", canHint: false }),
  showAnswered: (i) => ({
    target: i.target, learner: colorName(i.learner), orientation: colorName(i.learner), answer: i.answer, ownMoves: ownMoves(i), holdMoves: LESSON_RULES.holdMoves,
    canHint: i.help === "ask" && !i.result && i.hint < LESSON_RULES.maxHint,
    ...(i.help === "full" ? { keySquares: keySquares(i.fen), idea: i.result ? null : hintIdea(i.fen).idea } : i.hint ? hintDto(i) : {}),
  }),
  explain: (i) => ({ why: resultReason(i.startFen), startKeySquares: i.result ? keySquares(i.startFen) : undefined }),
};
