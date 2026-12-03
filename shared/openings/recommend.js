/**
 * What to study for an opening gap. A short, hand-curated catalogue: one sound, popular line per situation,
 * chosen to fit what the player already plays where possible (e.g. a Caro-Kann player gets the Slav against 1.d4).
 * It is a suggestion to study, not an engine verdict.
 */
import { normalizeSans } from "./families.js";

export const RECOMMENDATIONS = {
  "slav": ["d4", "d5", "c4", "c6"],
  "queens-gambit-declined": ["d4", "d5", "c4", "e6"],
  "kings-indian": ["d4", "Nf6", "c4", "g6"],
  "anti-london": ["d4", "d5", "Bf4", "c5"],
  "reversed-sicilian": ["c4", "e5"],
  "english-caro": ["c4", "c6"],
  "reti-d5": ["Nf3", "d5"],
  "scotch-classical": ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5"],
  "ruy-morphy": ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"],
  "giuoco-pianissimo": ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6"],
  "vienna-nf6": ["e4", "e5", "Nc3", "Nf6"],
  "bishops-nf6": ["e4", "e5", "Bc4", "Nf6", "d3", "c6"],
  "kings-gambit-accepted": ["e4", "e5", "f4", "exf4", "Nf3", "d6"],
  "four-knights": ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6"],
  "center-game-nc6": ["e4", "e5", "d4", "exd4", "Qxd4", "Nc6"],
  "alapin": ["e4", "c5", "c3"],
  "french-advance": ["e4", "e6", "d4", "d5", "e5"],
  "caro-advance": ["e4", "c6", "d4", "d5", "e5"],
  "scandinavian-main": ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5", "d4"],
  "modern-be3": ["e4", "g6", "d4", "Bg7", "Nc3", "d6", "Be3"],
  "pirc-be3": ["e4", "d6", "d4", "Nf6", "Nc3", "g6", "Be3"],
  "alekhine-modern": ["e4", "Nf6", "e5", "Nd5", "d4", "d6", "Nf3"],
  "petrov-classical": ["e4", "e5", "Nf3", "Nf6", "Nxe5", "d6", "Nf3", "Nxe4", "d4"],
  "philidor-d4": ["e4", "e5", "Nf3", "d6", "d4"],
  "two-knights-d3": ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "d3"],
  "nimzowitsch-d4": ["e4", "Nc6", "Nf3", "d6", "d4"],
  "london-system": ["d4", "Nf6", "Bf4"],
};

/** The player's habits: reply to 1.e4 as Black, and first move as White. */
export function repertoire(records) {
  const top = (values) => {
    const counts = new Map();
    for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const black = records.filter((r) => r.color === "black").map((r) => normalizeSans(r.sans));
  const white = records.filter((r) => r.color === "white").map((r) => normalizeSans(r.sans));
  return {
    blackVsE4: top(black.filter((s) => s[0] === "e4").map((s) => s[1])),
    blackVsD4: top(black.filter((s) => s[0] === "d4").map((s) => s[1])),
    whiteFirst: top(white.map((s) => s[0])),
  };
}

function againstD4(rep) {
  if (rep.blackVsE4 === "c6") return { id: "slav", basis: "repertoire", related: "c6" };
  if (rep.blackVsE4 === "e6") return { id: "queens-gambit-declined", basis: "repertoire", related: "e6" };
  if (rep.blackVsE4 === "g6" || rep.blackVsE4 === "d6") return { id: "kings-indian", basis: "repertoire", related: rep.blackVsE4 };
  return { id: "queens-gambit-declined", basis: "default", related: null };
}

const BLACK = {
  "1.d4": againstD4, "queens-pawn": againstD4, "queens-gambit": againstD4, "indian": againstD4,
  "london": () => ({ id: "anti-london", basis: "default", related: null }),
  "1.c4": (rep) => rep.blackVsE4 === "c6" ? { id: "english-caro", basis: "repertoire", related: "c6" }
    : { id: "reversed-sicilian", basis: rep.blackVsE4 === "e5" ? "repertoire" : "default", related: rep.blackVsE4 === "e5" ? "e5" : null },
  "english": (rep) => BLACK["1.c4"](rep),
  "1.Nf3": () => ({ id: "reti-d5", basis: "default", related: null }),
  "reti": () => ({ id: "reti-d5", basis: "default", related: null }),
  "scotch": () => ({ id: "scotch-classical", basis: "default", related: null }),
  "ruy-lopez": () => ({ id: "ruy-morphy", basis: "default", related: null }),
  "italian": () => ({ id: "giuoco-pianissimo", basis: "default", related: null }),
  "vienna": () => ({ id: "vienna-nf6", basis: "default", related: null }),
  "bishops-opening": () => ({ id: "bishops-nf6", basis: "default", related: null }),
  "kings-gambit": () => ({ id: "kings-gambit-accepted", basis: "default", related: null }),
  "three-four-knights": () => ({ id: "four-knights", basis: "default", related: null }),
  "center-game": () => ({ id: "center-game-nc6", basis: "default", related: null }),
};

const WHITE = {
  "1.e4 c5": () => ({ id: "alapin", basis: "default", related: null }), "sicilian": () => WHITE["1.e4 c5"](),
  "1.e4 e6": () => ({ id: "french-advance", basis: "default", related: null }), "french": () => WHITE["1.e4 e6"](),
  "1.e4 c6": () => ({ id: "caro-advance", basis: "default", related: null }), "caro-kann": () => WHITE["1.e4 c6"](),
  "1.e4 d5": () => ({ id: "scandinavian-main", basis: "default", related: null }), "scandinavian": () => WHITE["1.e4 d5"](),
  "1.e4 g6": () => ({ id: "modern-be3", basis: "default", related: null }), "modern-pirc": () => WHITE["1.e4 g6"](),
  "1.e4 d6": () => ({ id: "pirc-be3", basis: "default", related: null }),
  "1.e4 Nf6": () => ({ id: "alekhine-modern", basis: "default", related: null }), "alekhine": () => WHITE["1.e4 Nf6"](),
  "1.e4 Nc6": () => ({ id: "nimzowitsch-d4", basis: "default", related: null }), "nimzowitsch": () => WHITE["1.e4 Nc6"](),
  "petrov": () => ({ id: "petrov-classical", basis: "default", related: null }),
  "philidor": () => ({ id: "philidor-d4", basis: "default", related: null }),
  "two-knights": () => ({ id: "two-knights-d3", basis: "default", related: null }),
  "1.d4 Nf6": () => ({ id: "london-system", basis: "default", related: null }),
  "indian": () => ({ id: "london-system", basis: "default", related: null }),
  "kings-indian": () => ({ id: "london-system", basis: "default", related: null }),
};

/**
 * Recommendation for one gap. A first-move gap with a single family gap below it is answered for that family when
 * the catalogue has nothing more specific for the first move. Unknown situations get a generic "main line" advice.
 */
export function recommendFor(gap, rep) {
  const table = gap.color === "black" ? BLACK : WHITE;
  const candidates = [gap.id, ...(gap.children ?? []).map((c) => c.id)];
  for (const key of candidates) {
    const rule = table[key];
    if (rule) {
      const rec = rule(rep);
      return { ...rec, line: RECOMMENDATIONS[rec.id] };
    }
  }
  return { id: "main-line", basis: "default", related: null, line: null };
}
