import { describe, expect, it } from "vitest";
import { buildClaimFacts, pinsOn, verifyClaims } from "./claims.js";
import { Chess } from "chess.js";

const fact = (id, kind, data) => ({ id, kind, text: id, data });
const FACTS = [
  fact("LOSS", "material", { line: "played", delta: -3, pieces: ["knight"], won: [], lost: ["knight"] }),
  fact("GAIN", "material", { line: "best", delta: 4, pieces: ["queen", "rook", "pawn"], won: ["queen"], lost: ["rook"] }),
  fact("TRADE", "material", { line: "best", delta: 2, pieces: ["knight", "pawn"], won: ["knight"], lost: ["pawn"] }),
  fact("PAWNS", "material", { line: "best", delta: 2, pieces: ["pawn", "pawn"], won: ["pawn", "pawn"], lost: [] }),
  fact("LEVEL", "material", { line: "best", delta: 0, pieces: [], won: [], lost: [] }),
  fact("REF", "refutation", { line: "played", capture: true, recapturable: false, captured: "pawn", pieces: ["pawn", "queen", "rook"], attacked: ["queen", "rook"], by: ["knight"], threat: true }),
  fact("HANG", "hanging", { line: "played", pieces: ["rook"], square: "a1" }),
  fact("BEFORE", "threat", { phase: "before", pieces: ["bishop"], square: "c4" }),
  fact("FORK", "threat", { phase: "best-move", double: true, pieces: ["queen", "rook"], targets: [{ piece: "queen", by: { piece: "knight" } }, { piece: "rook", by: { piece: "knight" } }] }),
  fact("CHECK", "threat", { phase: "best-move", double: false, pieces: ["king"], targets: [] }),
  fact("KING", "king", { line: "played", weakened: true }),
  fact("MATED", "mate", { line: "played", against: true }),
  fact("MATES", "mate", { line: "best", against: false }),
  fact("PIN", "pin", { phase: "played", pieces: ["bishop", "knight", "queen"], square: "f6" }),
  fact("LINE", "line", { best: ["Nd5", "Kh8", "Nxc7"], played: ["Nf6", "Nxc7", "Rb8"] }),
];
const check = (text, ids = [], options) => verifyClaims([{ text, fact_ids: ids }], FACTS, options);

describe("claims that match the facts pass", () => {
  it.each([
    ["Tu jugada pierde un caballo.", ["LOSS"]],
    ["Después de eso perdiste un caballo.", ["LOSS"]],
    ["El rival ganó un caballo.", ["LOSS"]],
    ["Así el rival te gana el caballo.", ["LOSS"]],
    ["Quedas con una pieza menos.", ["LOSS"]],
    ["Con Nf6 pierdes una pieza.", ["LOSS"]],
    ["Your opponent wins a knight.", ["LOSS"]],
    ["This costs you a knight.", ["LOSS"]],
    ["You end up a piece down after that.", ["LOSS"]],
    ["Dein Zug verliert einen Springer.", ["LOSS"]],
    ["Der Gegner gewinnt deinen Springer.", ["LOSS"]],
    ["Du hast einen Springer verloren.", ["LOSS"]],
    ["Nd5 gana la dama por una torre.", ["GAIN"]],
    ["Your move wins the queen for a rook.", ["GAIN"]],
    ["El rival pierde la dama.", ["GAIN"]],
    ["Entregas un peón, pero ganas el caballo.", ["TRADE"]],
    ["Ganas dos peones.", ["PAWNS"]],
    ["Nd5 wins two pawns.", ["PAWNS"]],
    ["No pierdes material en esa línea.", ["LEVEL"]],
    ["La respuesta Nxc7 gana un peón y ataca la dama y la torre a la vez.", ["REF"]],
    ["Nxc7 is a fork of queen and rook.", ["REF"]],
    ["Eso permite una horquilla de caballo.", ["REF"]],
    ["Tu jugada deja colgada la torre y puedes perder la torre.", ["HANG"]],
    ["After Nf6 your rook hangs, so you could lose the rook.", ["HANG"]],
    ["El rival amenaza con capturar el alfil.", ["BEFORE"]],
    ["Your knight attacks the queen and the rook at the same time.", ["FORK"]],
    ["Tu caballo hace una horquilla a la dama y a la torre.", ["FORK"]],
    ["El rey rival queda expuesto.", ["CHECK"]],
    ["Tu rey queda expuesto.", ["KING"]],
    ["Te dan mate.", ["MATED"]],
    ["Puedes dar mate.", ["MATES"]],
    ["Your opponent gives mate.", ["MATED"]],
    ["Tu caballo queda clavado contra la dama.", ["PIN"]],
    ["The knight is pinned by the bishop.", ["PIN"]],
    ["Der Springer ist gefesselt.", ["PIN"]],
    // Advice and ideas assert nothing about this position.
    ["Antes de mover, busca horquillas y clavadas.", []],
    ["Before every move, look for forks and pins.", []],
    ["¿Qué pieza tuya queda clavada?", []],
    ["Ganas tiempo contra la dama y mejoras tu torre.", []],
    ["You won't lose the knight in that line.", ["LEVEL"]],
    ["Do not drop back with the knight; improve the bishop.", []],
    ["Tu rey pierde la cobertura de peones.", ["KING"]],
    ["The king loses pawn cover.", ["KING"]],
    ["You win time and activate the rook.", []],
    ["Buena partida: ganaste espacio con tus peones.", []],
  ])("%s", (text, ids) => { expect(check(text, ids)).toMatchObject({ ok: true }); });
});

describe("claims that contradict the facts, or go beyond them, are rejected", () => {
  it.each([
    ["Con tu jugada ganas un caballo.", ["LOSS"], "wrong_side_material"],
    ["Your move wins a knight.", ["LOSS"], "wrong_side_material"],
    ["Du gewinnst einen Springer.", ["LOSS"], "wrong_side_material"],
    ["Nf6 gana un caballo.", ["LOSS"], "wrong_side_material"],
    ["El rival gana la dama.", ["GAIN"], "wrong_side_material"],
    ["Pierdes tu dama.", ["GAIN"], "wrong_side_material"],
    ["Pierdes un peón.", ["TRADE"], "wrong_side_material"],
    ["Tu jugada pierde un caballo y dos torres.", ["LOSS"], "unsupported_material"],
    ["You win three pawns.", ["PAWNS"], "unsupported_material"],
    ["Ganas dos caballos.", ["TRADE"], "unsupported_material"],
    ["El rival ganó la dama.", [], "unsupported_material"],
    ["Tu jugada perdió la torre.", [], "unsupported_material"],
    ["Quedas con una torre menos.", [], "unsupported_material"],
    ["You are a rook up.", [], "unsupported_material"],
    ["Tu jugada pierde la torre.", ["HANG"], "unsupported_material"],
    ["Tu jugada pierde el alfil.", ["BEFORE"], "unsupported_material"],
    ["El rey rival queda expuesto.", ["KING"], "wrong_side_king"],
    ["Your king is exposed.", ["CHECK"], "unsupported_king"],
    ["Puedes dar mate.", ["MATED"], "wrong_side_mate"],
    ["Te dan mate.", ["MATES"], "wrong_side_mate"],
    ["El rival amenaza con ganar la torre.", ["BEFORE"], "unsupported_material"],
    ["Tu alfil queda clavado y no puede moverse.", [], "unsupported_pin"],
    ["Your rook is pinned.", ["PIN"], "unsupported_pin"],
    ["Esto permite una horquilla de caballo.", [], "unsupported_fork"],
    ["El caballo ataca a la dama y a la torre a la vez.", [], "unsupported_fork"],
    ["Tu caballo hace una horquilla al rey y a la torre.", ["FORK"], "unsupported_fork"],
    ["Das ist eine Gabel.", ["HANG"], "unsupported_fork"],
  ])("%s", (text, ids, reason) => { expect(check(text, ids)).toMatchObject({ ok: false, reason }); });
});

describe("who the reader is", () => {
  it("does not judge 'you' in a refutation drill, where the reader plays the reply, but still reads the moves", () => {
    expect(check("Ganas un caballo.", ["LOSS"], { youArePlayer: false })).toMatchObject({ ok: true });
    expect(check("Nxc7 gana un caballo.", ["LOSS"], { youArePlayer: false })).toMatchObject({ ok: true });
    expect(check("Nf6 gana un caballo.", ["LOSS"], { youArePlayer: false })).toMatchObject({ ok: false });
    expect(check("Ganas una torre.", ["LOSS"], { youArePlayer: false })).toMatchObject({ ok: false });
  });
});

describe("pin facts", () => {
  it("finds pins to the king and to a more valuable piece, not pawns or empty x-rays", () => {
    const pins = pinsOn(new Chess("rnbqkb1r/ppp2ppp/4pn2/3p2B1/3P4/2N5/PPP1PPPP/R2QKBNR b KQkq - 1 4"));
    expect(pins.map((p) => [p.by.square, p.pinned.square, p.behind.square])).toEqual([["g5", "f6", "d8"]]);
  });
  it("lists the pin with its phase before the line fact", () => {
    const facts = buildClaimFacts({ fen: "rnbqkbnr/ppp2ppp/4p3/3p4/3P4/2N5/PPP1PPPP/R1BQKBNR b KQkq - 0 3", playedUci: "g8f6", replyUci: ["c1g5"], bestUci: ["f8b4"] });
    expect(facts.filter((f) => f.kind === "pin").map((f) => [f.data.phase, f.data.square])).toEqual([["best", "c3"], ["reply", "f6"]]);
    expect(facts.at(-1).kind).toBe("line");
  });
});
