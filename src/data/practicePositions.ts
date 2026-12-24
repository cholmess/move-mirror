import { Chess } from "chess.js";
function position(moves: string[]) {
  const chess = new Chess();
  for (const san of moves) chess.move(san);
  return chess.fen();
}
/** General training positions; no claim of player-specific weakness or optimal plan. */
export const practicePositions = [
  { id: "closedFrench", fen: position(["e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3", "Qb6", "a3", "Nh6"]), color: "white" as const },
  { id: "closedKings", fen: position(["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6", "Nf3", "O-O", "Be2", "e5", "O-O", "Nc6", "d5", "Ne7"]), color: "white" as const },
  { id: "caroAdvance", fen: position(["e4", "c6", "d4", "d5", "e5", "Bf5", "Nf3", "e6", "Be2", "c5", "Be3", "Nd7", "O-O", "Ne7"]), color: "white" as const },
  { id: "minorityAttack", fen: position(["d4", "d5", "c4", "e6", "Nc3", "Nf6", "cxd5", "exd5", "Bg5", "Be7", "e3", "O-O", "Bd3", "Nbd7", "Qc2", "Re8", "Nf3", "Nf8", "O-O", "c6"]), color: "white" as const },
  { id: "isolatedPawn", fen: position(["e4", "c6", "d4", "d5", "exd5", "cxd5", "c4", "Nf6", "Nc3", "e6", "Nf3", "Be7", "cxd5", "Nxd5", "Bd3", "Nc6", "O-O", "O-O", "Re1", "Nf6"]), color: "white" as const },
  { id: "oppositeCastling", fen: position(["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6", "Be3", "Bg7", "f3", "O-O", "Qd2", "Nc6", "Bc4", "Bd7", "O-O-O", "Rc8", "Bb3", "Ne5"]), color: "white" as const },
  { id: "stonewall", fen: position(["d4", "f5", "g3", "Nf6", "Bg2", "e6", "Nf3", "d5", "O-O", "Bd6", "c4", "c6", "b3", "Qe7", "Ne5", "O-O", "Bb2"]), color: "black" as const },
  { id: "kingsIndianAttack", fen: position(["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6", "Nf3", "O-O", "Be2", "e5", "O-O", "Nc6", "d5", "Ne7", "Ne1", "Nd7", "Be3", "f5", "f3", "f4", "Bf2", "g5", "c5"]), color: "black" as const },
  { id: "closedSpanish", fen: position(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7", "Re1", "b5", "Bb3", "d6", "c3", "O-O", "h3", "Na5", "Bc2", "c5", "d4", "Qc7"]), color: "white" as const },
  { id: "benoni", fen: position(["d4", "Nf6", "c4", "c5", "d5", "e6", "Nc3", "exd5", "cxd5", "d6", "e4", "g6", "Nf3", "Bg7", "Be2", "O-O", "O-O", "Re8", "Nd2", "Na6"]), color: "white" as const },
  { id: "hedgehog", fen: position(["c4", "c5", "Nf3", "Nf6", "Nc3", "e6", "g3", "b6", "Bg2", "Bb7", "O-O", "Be7", "d4", "cxd4", "Qxd4", "d6", "Rd1", "a6", "b3", "Nbd7", "e4", "Qc7", "Bb2", "O-O"]), color: "white" as const },
  { id: "colle", fen: position(["d4", "d5", "Nf3", "Nf6", "e3", "e6", "Bd3", "c5", "c3", "Nc6", "Nbd2", "Bd6", "O-O", "O-O", "dxc5", "Bxc5", "e4", "Qc7"]), color: "white" as const },
];
