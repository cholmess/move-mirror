/**
 * "Your own analysis": what the player thought at a key moment, typed or dictated, compared with the engine facts.
 * The checks here are deterministic (chess.js and plain text matching), so they work without Claude and give the
 * weekly plan a "how you think" signal: did you name the opponent's reply, did you consider the opponent at all,
 * how many candidate moves did you name. Claude's wording is optional and verified against the same tokens.
 */
import { Chess } from "chess.js";
import { allowedTokens } from "./explain.js";

export const THINKING_VERSION = "think-aloud-v1";
export const MAX_THOUGHT_CHARS = 1500;
export const THOUGHT_SOURCES = ["text", "voice"];

/** Trimmed, length-capped thought text, or null when empty. */
export function normalizeThought(text) {
  if (typeof text !== "string") return null;
  const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_THOUGHT_CHARS);
  return clean || null;
}

// Dictation writes squares as words ("efe tres", "eff three", "ef drei"). Only a file word followed by a rank word
// counts, so ordinary words like "de" or "e" stay untouched unless a number follows them.
const FILES = {
  a: "a", ah: "a",
  b: "b", be: "b", bee: "b", "bé": "b",
  c: "c", ce: "c", "cé": "c", see: "c", cee: "c", zeh: "c",
  d: "d", de: "d", dee: "d", "dé": "d",
  e: "e", "é": "e",
  f: "f", efe: "f", ef: "f", eff: "f",
  g: "g", ge: "g", gee: "g", "gé": "g",
  h: "h", hache: "h", ache: "h", aitch: "h", ha: "h",
};
const RANKS = {
  "1": "1", uno: "1", one: "1", eins: "1",
  "2": "2", dos: "2", two: "2", zwei: "2",
  "3": "3", tres: "3", three: "3", drei: "3",
  "4": "4", cuatro: "4", four: "4", vier: "4",
  "5": "5", cinco: "5", five: "5", "fünf": "5", fuenf: "5",
  "6": "6", seis: "6", six: "6", sechs: "6",
  "7": "7", siete: "7", seven: "7", sieben: "7",
  "8": "8", ocho: "8", eight: "8", acht: "8",
};
const FILE_WORDS = Object.keys(FILES).sort((a, b) => b.length - a.length).join("|");
const RANK_WORDS = Object.keys(RANKS).sort((a, b) => b.length - a.length).join("|");
const SPOKEN_SQUARE = new RegExp(`(^|[^\\p{L}\\d])(${FILE_WORDS})\\s+(${RANK_WORDS})(?=$|[^\\p{L}\\d])`, "giu");

/** Turns spoken squares into algebraic ones: "caballo a efe tres" → "caballo a f3". */
export function normalizeSpokenSquares(text) {
  return String(text ?? "").replace(SPOKEN_SQUARE, (_, pre, file, rank) => `${pre}${FILES[file.toLowerCase()]}${RANKS[rank.toLowerCase()]}`);
}

// Words that show the player looked at the other side of the board. Accents are stripped before matching.
const OPPONENT_WORDS = [
  // es
  "rival", "oponente", "contrario", "amenaza", "amenazas", "amenazaba", "jaque", "jaques", "captura", "capturas", "come", "comer", "comia", "responde", "respuesta", "clavada", "horquilla", "doble ataque", "colgada", "colgando", "indefensa",
  // en
  "opponent", "threat", "threats", "threaten", "check", "checks", "capture", "captures", "takes", "reply", "response", "pin", "fork", "hanging", "undefended", "blunder check",
  // de
  "gegner", "drohung", "drohungen", "schach", "schlagen", "schlagt", "nimmt", "antwort", "fesselung", "gabel", "hangend", "ungedeckt",
];
const strip = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const OPPONENT_RE = new RegExp(`(^|[^a-z])(${OPPONENT_WORDS.map(w => w.replace(/ /g, "\\s+")).join("|")})(?=$|[^a-z])`);

const SAN_RE = /\b(?:O-O(?:-O)?|[KQRBNDTACLS][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;
// Spanish and German piece letters (D/T/A/C, D/T/L/S) map to SAN so "Cf3" or "Sf3" is still Nf3.
const LOCAL_PIECES = { D: "Q", T: "R", A: "B", C: "N", L: "B", S: "N" };

/** Legal moves (in SAN) the player named for the side to move, in any of the supported piece-letter sets. */
export function namedCandidates(text, fen) {
  const out = [];
  let chess; try { chess = new Chess(fen); } catch { return out; }
  const legal = chess.moves();
  const bySan = new Map(legal.map(s => [s.replace(/[+#]$/, ""), s]));
  for (const raw of normalizeSpokenSquares(text).match(SAN_RE) ?? []) {
    let token = raw.replace(/[+#]$/, "");
    if (LOCAL_PIECES[token[0]] && token.length > 2) token = LOCAL_PIECES[token[0]] + token.slice(1);
    const san = bySan.get(token);
    if (san && !out.includes(san)) out.push(san);
  }
  return out;
}

/**
 * Deterministic reading of a thought against the facts of the moment.
 * @returns {{ mentionsOpponent: boolean, sawReply: boolean|null, candidates: string[], words: number }}
 *   sawReply is null when there is no punishing reply to see.
 */
// Negations: "no miré al rival", "I didn't check his threats", "nicht an den Gegner gedacht". A mention inside a clause
// that has a negation before it does not count. Clauses split at punctuation and at contrast words.
const NEGATIONS = ["no", "nunca", "ni", "sin", "tampoco", "olvide", "not", "never", "didnt", "dont", "doesnt", "wasnt", "without", "forgot", "nicht", "kein", "keine", "keinen", "nie", "ohne", "vergessen", "ubersehen"];
const NEGATION_RE = new RegExp(`(^|[^a-z])(${NEGATIONS.join("|")})(?=$|[^a-z])|n't`);
const CLAUSE_SPLIT = /[.;:!?\n,]+|\s(?:pero|sino|aunque|but|although|though|however|aber|sondern|obwohl)\s/;

function clauses(text) { return strip(text).replace(/[’']/g, "'").split(CLAUSE_SPLIT).map(c => c.trim()).filter(Boolean); }

/** True when `match` finds something in a clause with no negation before it. */
function affirmed(clauseList, match) {
  for (const clause of clauseList) {
    const at = match(clause); if (at < 0) continue;
    if (!NEGATION_RE.test(clause.slice(0, at).replace(/n't/g, " not ").replace(/'/g, ""))) return true;
  }
  return false;
}

export function readThought(text, facts, fen) {
  const thought = normalizeThought(text) ?? "";
  const spoken = normalizeSpokenSquares(thought);
  const list = clauses(spoken);
  const reply = facts?.punish?.firstSan ?? null;
  let sawReply = null;
  if (reply) {
    const bare = reply.replace(/[+#]$/, "");
    const square = bare.match(/[a-h][1-8]/g)?.at(-1) ?? null;
    const local = Object.entries(LOCAL_PIECES).filter(([, en]) => en === bare[0]).map(([l]) => l + bare.slice(1));
    const targets = [bare, ...local, ...(square ? [square] : [])].map(t => strip(t));
    sawReply = affirmed(list, (clause) => {
      for (const t of targets) { const m = clause.match(new RegExp(`(^|[^\\p{L}\\d])${t.replace(/[+]/g, "\\+")}(?=$|[^\\p{L}\\d])`, "u")); if (m) return m.index + m[1].length; }
      return -1;
    });
  }
  const mentionsOpponent = affirmed(list, (clause) => { const m = clause.match(OPPONENT_RE); return m ? m.index + m[1].length : -1; }) || Boolean(sawReply);
  return { mentionsOpponent, sawReply, candidates: namedCandidates(thought, fen), words: thought ? thought.split(" ").length : 0 };
}

/** Moves and squares coach feedback may mention: the verified lines plus the legal moves the player named. */
export function thinkingTokens(facts, candidates = []) {
  const tokens = allowedTokens(facts);
  for (const san of candidates) {
    tokens.add(san); tokens.add(san.replace(/[+#]$/, ""));
    for (const sq of san.match(/[a-h][1-8]/g) ?? []) tokens.add(sq);
  }
  return tokens;
}

const SAN_OR_SQUARE = /\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)/g;

/** Rejects coach feedback that names a move or square outside the verified lines and the player's own candidates. */
export function verifyThinkingFeedback(text, facts, candidates = []) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1200) return { ok: false, reason: "too_long" };
  const allowed = thinkingTokens(facts, candidates);
  const unknown = (text.match(SAN_OR_SQUARE) ?? []).filter(t => !allowed.has(t) && !allowed.has(t.replace(/[+#]$/, "")));
  return unknown.length ? { ok: false, reason: "unverified_move", unknown } : { ok: true };
}

/**
 * How the player thinks, over a set of analysed moments: share of moments where they considered the opponent,
 * share where they named the actual punishing reply, and average named candidates.
 */
export function thinkingStats(entries) {
  const list = entries.filter(e => e && e.read);
  const withReply = list.filter(e => e.read.sawReply !== null);
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
  return {
    analyses: list.length,
    voice: list.filter(e => e.source === "voice").length,
    consideredOpponentPct: pct(list.filter(e => e.read.mentionsOpponent).length, list.length),
    sawReplyPct: pct(withReply.filter(e => e.read.sawReply).length, withReply.length),
    avgCandidates: list.length ? Math.round((list.reduce((n, e) => n + e.read.candidates.length, 0) / list.length) * 10) / 10 : null,
  };
}
