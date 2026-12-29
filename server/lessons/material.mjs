/**
 * Material safety, as a lesson: answer one question about the board (tap a piece, or "none"), then play a move that
 * keeps the material. Bank positions were checked with Stockfish move by move (scripts/build-material-lesson.mjs).
 * In practice, positions from the player's own games come first when there are any that fit; the starting point and
 * the test only use bank positions, so they measure the same thing for everybody. In the player's own positions
 * Stockfish checks each move when it is played (verify), with the bank's limit.
 */
import { readFileSync } from "node:fs";
import { Chess } from "chess.js";
import { ALTERNATIVE_RULES, checkAlternative } from "../../shared/evaluation/alternative.js";
import { positionKey } from "../../shared/positions/seen.js";

import { LEARN_STEPS, LESSON_RULES } from "../../shared/lessons/material-content.js";
import { FAMILIES, NONE, decoys, howLeft, leftBehind, materialKey, poisoned, sanOf, threatened, toMove, whyLoose } from "../../shared/lessons/material.js";

const BANK = JSON.parse(readFileSync(new URL("../../shared/lessons/material-positions.json", import.meta.url), "utf8"));
/** Centipawns against the best move from which a move fails, as in scripts/build-material-lesson.mjs. */
const OWN_RULES = Object.freeze({ ...ALTERNATIVE_RULES, marginCp: 169 });
/** Positions of the teaching part are never used to measure. */
const TAUGHT = new Set(LEARN_STEPS.filter((s) => s.fen).map((s) => materialKey(s.fen)));
const colorName = (c) => (c === "w" ? "white" : "black");
const arrowOf = (u) => (u ? { from: u.slice(0, 2), to: u.slice(2, 4) } : null);
const turnOf = (fen) => fen.split(" ")[1];
/** The board the question is about: for "what do I leave behind", the one after the move the player has in mind. */
const askedFen = (i) => { if (i.family !== "leave") return i.startFen; const c = new Chess(i.startFen); c.move(toMove(i.idea)); return c.fen(); };
/** Where a piece stands now, when the question is about the board after the move in mind. */
const onBoard = (i, square) => (i.family === "leave" && square === i.idea.slice(2, 4) ? i.idea.slice(0, 2) : square);
const needsAnswer = (i) => !i.answer;

/**
 * A decision from the player's games that this lesson can use: they lost a piece, the board facts show which one,
 * and it either was already in danger or was left behind by the move they played. `bad` starts with that move only;
 * the others are judged by the engine when they come up.
 */
export function ownPosition(row) {
  if (row?.patternId !== "piece-loss" || !row.fen || !row.moveUci || !row.replyUci || !row.referenceUci) return null;
  try {
    const danger = threatened(row.fen); if (!danger?.clean) return null;
    const square = row.replyUci.slice(2, 4); const left = leftBehind(row.fen, row.moveUci);
    if (left.check || left.squares.length !== 1 || left.squares[0] !== square) return null;
    if (row.referenceUci === row.moveUci) return null;
    const bad = { [row.moveUci]: row.replyUci };
    const base = { fen: row.fen, last: null, best: row.referenceUci, bad, own: { gameId: row.gameId ?? null, moveNumber: Number(row.fen.split(" ")[5]) || null } };
    if (danger.squares.length === 1 && danger.squares[0] === square) return { family: "threat", answer: square, ...base };
    return danger.squares.length ? null : { family: "leave", answer: square, idea: row.moveUci, ...base };
  } catch { return null; }
}

/** Pieces the question turns on, with how many attack and guard each one. */
function counts(i) {
  const fen = askedFen(i); const c = new Chess(fen); const me = turnOf(i.startFen); const foe = me === "w" ? "b" : "w";
  const own = i.family !== "take";
  const lures = own ? decoys(fen, me) : poisoned(i.startFen).map((p) => p.square);
  const squares = [...new Set([...(i.truth === NONE ? [] : [i.truth]), ...lures])].sort();
  return squares.map((square) => ({ square, piece: c.get(square).type, attackers: c.attackers(square, own ? foe : me).length, guards: c.attackers(square, own ? me : foe).length }));
}

/** What the right answer was and the fact behind it. */
function why(i) {
  const fen = askedFen(i); const c = new Chess(fen);
  if (i.truth !== NONE) {
    const w = whyLoose(fen, i.truth);
    return { key: `${i.family}.${i.family === "leave" ? howLeft(i.startFen, i.idea, i.truth) : "yes"}`, square: i.truth, piece: w.piece, reason: w.reason, attackers: w.attackers.length, guards: w.guards.length, idea: i.idea ? sanOf(i.startFen, i.idea) : null };
  }
  const row = counts(i).sort((a, b) => b.attackers - a.attackers)[0];
  return { key: `${i.family}.no`, square: row?.square ?? null, piece: row?.piece ?? null, reason: null, attackers: row?.attackers ?? 0, guards: row?.guards ?? 0, idea: i.idea ? sanOf(i.startFen, i.idea) : null, guarded: row ? c.get(row.square)?.color === turnOf(i.startFen) : false };
}

/** Why a move loses material: what the opponent takes, or the chance it lets go. */
function explainMove(i, uci) {
  const left = leftBehind(i.startFen, uci); const w = left.moves.find((m) => m.kind === "piece");
  const right = { uci: i.best, san: sanOf(i.startFen, i.best) };
  const base = { fen: i.startFen, uci, san: sanOf(i.startFen, uci), right };
  const after = new Chess(i.startFen); after.move(toMove(uci));
  if (w) return { ...base, reason: i.family === "threat" && w.square === i.truth ? "still_there" : "drops", square: w.square, piece: w.piece, reply: { uci: w.uci, san: w.san } };
  if (i.family === "take" && i.truth !== NONE && uci.slice(2, 4) !== i.truth) return { ...base, reason: "let_go", square: i.truth, piece: new Chess(i.startFen).get(i.truth).type, reply: null };
  const reply = i.bad[uci]; return { ...base, reason: reply ? "line" : "worse", reply: reply ? { uci: reply, san: sanOf(after.fen(), reply) } : null };
}

/** @param ownRows analysed decisions of the player; @param recent positions seen lately in other modes (key → time); @param analyse engine search, or null */
export function createMaterialLesson({ ownRows = () => [], recent = () => new Map(), bank = BANK, analyse = null } = {}) {
  function ownPool(used) {
    let rows = []; let seen = new Map();
    try { rows = ownRows(); seen = recent(); } catch { rows = []; }
    const out = [];
    for (const row of [...rows].reverse()) {
      if (row.patternId !== "piece-loss" || !row.fen || used.has(materialKey(row.fen)) || seen.has(positionKey(row.fen))) continue;
      const p = ownPosition(row); if (p) out.push(p);
      if (out.length >= 12) break;
    }
    return out;
  }

  return {
    id: LESSON_RULES.id, rules: LESSON_RULES, ideas: [...FAMILIES], learnSteps: LEARN_STEPS.length,
    // `none`: whether the right answer is "nothing", so that neither answer can be guessed from the order.
    practice: [
      { family: "threat", help: "full", none: false }, { family: "take", help: "full", none: false }, { family: "leave", help: "full", none: false },
      { family: "take", help: "ask", none: true }, { family: "threat", help: "ask" }, { family: "leave", help: "ask" },
      { family: "leave", help: "none" }, { family: "take", help: "none" }, { family: "threat", help: "none" },
    ],

    pick(specs, { items, random }) {
      const used = new Set(items.map((i) => materialKey(i.startFen)));
      // Without an engine nobody could judge the moves in the player's own positions.
      const own = analyse && specs.some((s) => !s.measure) ? ownPool(used) : [];
      return specs.map((spec) => {
        const mine = spec.measure || spec.none || spec.bank ? null : own.find((p) => p.family === spec.family && !used.has(materialKey(p.fen)));
        const all = bank.filter((p) => p.family === spec.family); const fresh = all.filter((p) => !used.has(materialKey(p.fen)) && !(spec.measure && TAUGHT.has(materialKey(p.fen))));
        // One of the three per idea in the test has nothing to find, so always saying "none" does not pass. In practice,
        // about one in three; the starting point always has something.
        const none = spec.none ?? (spec.n === undefined ? !spec.measure && random() < 0.35 : spec.n === 0);
        const kind = (list) => list.filter((p) => (p.answer === NONE) === none);
        // To practise, another kind of answer or a known position is better than nothing. To measure it is not, so it is marked.
        const list = [kind(fresh), fresh, all].find((x) => x.length); const repeated = Boolean(spec.measure) && !kind(fresh).length;
        const p = mine ?? list[Math.floor(random() * list.length)];
        used.add(materialKey(p.fen));
        return { startFen: p.fen, fen: p.fen, last: p.last, truth: p.answer, idea: p.idea ?? null, best: p.best, bad: p.bad, own: p.own ?? null, played: null, ...(repeated ? { repeated } : {}) };
      });
    },

    needsAnswer,
    validAnswer: (v) => v === NONE || (typeof v === "string" && /^[a-h][1-8]$/.test(v)),
    // The piece that would move can be pointed at where it stands or where it would land.
    isRight: (i, v) => v === i.truth || (i.idea && v === i.idea.slice(0, 2) && i.truth === i.idea.slice(2, 4)),
    /** With nothing to save or win, the answer is the exercise. */
    endsWithAnswer: (i) => i.truth === NONE,

    /**
     * Only for the player's own positions, where just the move of the game and the best one are known. Returns how to
     * note the verdict on the item, or null when there is nothing to check or the engine gave no answer.
     */
    async verify(i, uci) {
      if (!i.own || !analyse || uci === i.best || Object.hasOwn(i.bad, uci) || i.checked?.includes(uci)) return null;
      try { new Chess(i.startFen).move(toMove(uci)); } catch { return null; }
      const replies = new Map();
      const watched = async (fen, options) => { const out = await analyse(fen, options); replies.set(fen, out?.lines?.[0]?.firstMoveUci ?? null); return out; };
      const { verified, accepted } = await checkAlternative({ fen: i.startFen, playedUci: uci, line: [i.best], analyse: watched, rules: OWN_RULES });
      if (!verified) return null;
      if (accepted) return (x) => ({ checked: [...(x.checked ?? []), uci] });
      const after = new Chess(i.startFen); after.move(toMove(uci));
      return (x) => ({ bad: { ...x.bad, [uci]: replies.get(after.fen()) ?? null } });
    },

    play(i, uci) {
      try { new Chess(i.startFen).move(toMove(uci)); } catch { throw new Error("invalid_move"); }
      const known = Object.hasOwn(i.bad, uci) || Object.hasOwn(i.bad, uci.slice(0, 4));
      if (known) return { mistake: explainMove(i, Object.hasOwn(i.bad, uci) ? uci : uci.slice(0, 4)) };
      const c = new Chess(i.startFen); c.move(toMove(uci));
      const changes = { fen: c.fen(), played: uci };
      // Not checked is neither right nor wrong.
      if (i.own && uci !== i.best && !i.checked?.includes(uci)) return { changes, done: "unchecked", result: "unchecked" };
      return { changes, done: "kept" };
    },

    // Where to look, which pieces, how many attack and guard them; after the answer, the move.
    maxHint: (i) => (needsAnswer(i) ? 3 : 4),
    nextHint: (i) => (needsAnswer(i) ? i.hint + 1 : 4),

    show: (i, { needsAnswer: asking }) => ({
      kind: i.family, fen: i.fen, turn: colorName(turnOf(i.startFen)), orientation: colorName(turnOf(i.startFen)), movesSan: [],
      lastMove: arrowOf(i.last), idea: i.idea ? { ...arrowOf(i.idea), san: sanOf(i.startFen, i.idea) } : null, own: i.own,
      canHint: i.help === "ask" && !i.result && i.hint < (asking ? 3 : 4),
      ...(i.help === "full" || (i.help === "ask" && i.hint >= 2) ? { look: counts(i).map((r) => onBoard(i, r.square)) } : {}),
      ...(i.help === "full" || (i.help === "ask" && i.hint >= 3) ? { counts: counts(i) } : {}),
    }),
    showAnswered: (i) => (i.result || i.help !== "none"
      ? { answer: i.answer, truth: i.truth, whyFacts: why(i), arrow: i.help === "ask" && i.hint >= 4 && !i.result ? arrowOf(i.best) : null }
      // Unaided, a right answer needs no comment: the move is still to be found.
      : { answer: i.answer, truth: i.truth }),
    explain: (i) => (i.result ? { whyFacts: why(i), playedSan: i.played ? sanOf(i.startFen, i.played) : null, best: { uci: i.best, san: sanOf(i.startFen, i.best) }, playedBest: i.played === i.best } : {}),
  };
}

