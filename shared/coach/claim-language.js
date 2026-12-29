/**
 * Reads what a coach sentence asserts, in Spanish, English and German, so shared/coach/claims.js can compare it with
 * the facts: who wins or loses which pieces and how many, whose king is exposed, who gives mate, and pins and forks.
 * Rules, not a parser: when the sentence does not say clearly who gains, the side is null ("unknown") and only the
 * pieces are checked. Accents are folded first, because \b does not see "ganó" or "perdió" as whole words.
 */
const strip = (text) => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "");
export const fold = (text) => strip(text).toLowerCase();

const PIECES = {
  pawn: ["peon", "peones", "pawn", "pawns", "bauer", "bauern"],
  knight: ["caballo", "caballos", "knight", "knights", "springer", "springers", "springern"],
  bishop: ["alfil", "alfiles", "bishop", "bishops", "laufer", "laufers", "laufern"],
  rook: ["torre", "torres", "rook", "rooks", "turm", "turme", "turmen", "turms"],
  queen: ["dama", "damas", "reina", "reinas", "queen", "queens", "dame", "damen"],
  piece: ["pieza", "piezas", "piece", "pieces", "figur", "figuren"],
  exchange: ["calidad", "exchange", "qualitat"],
  material: ["material"],
  king: ["rey", "king", "konig"],
};
const WORD_TO_PIECE = new Map(Object.entries(PIECES).flatMap(([piece, words]) => words.map((w) => [w, piece])));
const alt = (list) => [...list].sort((a, b) => b.length - a.length).join("|");
const PIECE = alt([...WORD_TO_PIECE.keys()].filter((w) => WORD_TO_PIECE.get(w) !== "king"));
const ANY_PIECE = alt(WORD_TO_PIECE.keys());

const NUMBERS = { dos: 2, two: 2, zwei: 2, tres: 3, three: 3, drei: 3, cuatro: 4, four: 4, vier: 4, 2: 2, 3: 3, 4: 4 };
const NUMBER = alt(Object.keys(NUMBERS));
const OWN = "tu|tus|your|dein|deine|deinen|deiner|deinem|deines";
const DET = `un|una|uno|el|la|los|las|al|lo|a|an|one|the|ein|eine|einen|einer|einem|eines|der|die|das|den|dem|des|su|sus|his|her|their|its|sein|seine|seinen|ihr|ihre|ihren|${OWN}`;
const FOE = "rival|rivales|oponente|adversario|contrario|opponent|enemy|gegner";
const FOE_AFTER = "(?:rival|enemig[oa]|contrari[oa]|del (?:rival|oponente|adversario)|de tu (?:rival|oponente|adversario)|(?:des|deines) gegners|of (?:the|your) opponent)";
const FOE_BEFORE = "(?:opponent'?s|opponent’s|enemy|gegnerisch\\w*)";
const SQUARE = "(?:(?:de|en|on|auf)\\s+)?[a-h][1-8]";

const GAIN = "gan(?:a|as|an|ar|ando|aste|o|aba|abas|aria|arias|ado|e|es|en|ara|aras|aran)|wins?|winning|won(?!['’]t)|picks? up|gewinn(?:t|st|en|e)|gewann(?:st)?|gewonnen";
const LOSE = "pierd(?:e|es|en|a|as)|perd(?:er|iendo|ia|ias|iste|io|ido|eria|erias|era|eras)|cae|caen|caera|loses?|losing|lost|drop(?:s|ping|ped)?|gives? up|giving up|gave up|verlier(?:t|st|en|e)|verlor(?:en|st)?|einbußen";
const COST = "te cuesta|te costo|te costaria|costs? you|kostet dich";
const HANG = "regal(?:a|as|ar|aste|o|ando)|entreg(?:a|as|ar|aste|o|ando)|cuelg(?:a|as)|hangs?|hanging|hung|hangt|hangen";
const SECOND_PERSON = /^(?:ganas|ganaste|ganabas|ganarias|ganaras|ganes|pierdes|pierdas|perdias|perdiste|perderias|perderas|regalas|regalaste|entregas|entregaste|cuelgas|gewinnst|gewannst|verlierst|verlorst)$/;
const VERB = new RegExp(`\\b(?:(${GAIN})|(${COST})|(${LOSE})|(${HANG}))\\b`, "g");

const NEGATED = /\b(?:no|sin|not|never|without|nicht|ohne|kein|keine|keinen|nunca|nie|nothing|don't|doesn't|didn't|won't|don’t|doesn’t|didn’t|won’t)\s+(?:[\p{L}'’]+\s+){0,2}$/u;
const SOFT = /\b(?:pued\w+|podri\w+|can|could|may|might|kann|kannst|konnte\w*|amenaz\w+|threat\w*|droh\w*|evit\w+|avoid\w*|prevent\w*|quiere\w*|wants?|will|would)\s+(?:[\p{L}'’]+\s+){0,3}$/u;
// The words between a verb and its object must not start another action.
const GAP_STOP = /,|\b(?:tiempos?|tempos?|time|zeit|back|zuruck|lose|win|perder|ganar|espacio|space|raum|cobertura|proteccion|escudo|refugio|control|cover|shelter|protection|shield|schutz|kontrolle|iniciativa|initiative|atac\w+|attack\w*|angr\w+|captur\w+|contra|against|donde|where|cuando|when|porque|because|weil|que|that|dass|partida|game|partie)\b/;
const COLOUR = /\b(?:blancas|negras|blanco|negro|white|black|weiß|schwarz)\b/g;
const START = "(?:^|[,(]\\s*|\\b(?:y|que|porque|pero|si|entonces|ahora|asi|and|but|because|that|so|then|if|now|while|mientras|und|dass|weil|aber|dann|wenn)\\s+)";
const YOU_SUBJECT = new RegExp(`${START}(?:(?:${OWN})\\s+(?!${FOE})[\\p{L}]+|you\\b|du\\b)`, "gu");
const FOE_SUBJECT = new RegExp(`(?:${START}(?:(?:el|tu|su|the|your|der|dein)\\s+)|\\b(?:permit\\w+|dej\\w+|da)\\s+(?:al|a tu)\\s+|\\b(?:allow\\w*|let\\w*|lasst|erlaubt)\\s+(?:the|your|den|dem|deinen|deinem)\\s+)(?:${FOE})\\b(?!['’]s)`, "gu");
const SAN = /(?:O-O(?:-O)?|\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|\b[a-h]x[a-h][1-8](?:=[QRBN])?|\b[a-h][1-8](?:=[QRBN])?)[+#]?/g;
const NOT_SUBJECT = /\b(?:tras|despues de|con|after|with|on|against|contra|nach|mit|gegen|de|en|auf|than|que|como|als)\s+(?:\d+\.+\s*)?$/;
const HANDS_OVER = /[,]|\b(?:permit\w+|allow\w*|dej\w+|lets?|lasst|erlaubt|evita\w*|avoid\w*|prevent\w*|que|which|because|porque|weil)\b/;

/** Clauses keep the original text (for SAN) next to the folded one; both have the same length. */
function clauses(text) {
  const plain = strip(text); const out = [];
  // A full stop after a move number ("1. e4") does not end the clause.
  for (const m of plain.matchAll(/(?:[^.;:!?]|(?<=\d)\.)+/g)) out.push({ san: m[0], text: m[0].toLowerCase() });
  return out;
}

const lastIndex = (re, text) => { let at = -1; for (const m of text.matchAll(re)) at = m.index + m[0].length; return at; };

/**
 * Who does the action at `index`: "player", "opponent" or null when the clause does not say.
 * @param {(san: string) => "player"|"opponent"|null} moverOf who plays a move of the engine lines
 */
function subjectAt(clause, index, { moverOf, you }) {
  const before = clause.text.slice(0, index);
  const cues = [
    { at: lastIndex(YOU_SUBJECT, before), who: you ? "player" : null },
    { at: lastIndex(FOE_SUBJECT, before), who: you ? "opponent" : null },
    { at: lastIndex(COLOUR, before), who: null },
  ];
  for (const m of clause.san.slice(0, index).matchAll(SAN)) {
    if (NOT_SUBJECT.test(before.slice(0, m.index))) continue;
    cues.push({ at: m.index + m[0].length, who: moverOf(m[0]) });
  }
  const cue = cues.filter((c) => c.at >= 0).sort((a, b) => b.at - a.at)[0];
  if (!cue || HANDS_OVER.test(before.slice(cue.at))) return null;
  return cue.who;
}

/** "with the rook" and "for a pawn" are not what is won or lost. Blanked, so positions stay the same. */
function withoutInstruments(text) {
  return text.replace(new RegExp(`\\b(?:con|with|mit|por|for|fur|gegen|a cambio de)\\s+(?:(?:${DET}|${NUMBER})\\s+)?(?:${PIECE})\\b(?:\\s+${SQUARE})?(?!\\s+(?:de\\s+)?(?:menos|mas|less|more|weniger|mehr|down|up))`, "g"), (m) => " ".repeat(m.length));
}

const OBJECT = new RegExp(`(?:\\b(${NUMBER})\\s+)?(?:[\\p{L}'’]+\\s+)?\\b(${PIECE})\\b(?!\\s+(?:ending|endgame|endings|endgames|endspiel|cover|shelter|shield|protection|structure))`, "u");
const MORE = new RegExp(`^(?:\\s+(?:${SQUARE}|${FOE_AFTER}|\\p{L}*(?:negr|blanc|limpi)\\p{L}*))*\\s*(?:,|\\by\\b|\\be\\b|\\band\\b|\\bund\\b|\\bplus\\b)+\\s*(?:(?:y|and|und)\\s+)?(?:(${NUMBER})\\s+|(?:${DET}|otr[oa]|another)\\s+)(?:${FOE_BEFORE}\\s+)?(${PIECE})\\b`, "u");

/** The pieces named as the object from the start of `text`, with how many, and whose they are when it says so. */
function objectsIn(text) {
  const first = text.match(OBJECT);
  if (!first || first.index > 40) return null;
  const pieceAt = first.index + first[0].length - first[2].length;
  if (GAP_STOP.test(text.slice(0, pieceAt))) return null;
  const items = [{ piece: WORD_TO_PIECE.get(first[2]), count: NUMBERS[first[1]] ?? 1 }];
  const lead = text.slice(0, pieceAt); let rest = text.slice(first.index + first[0].length);
  const owner = new RegExp(`\\b${FOE_BEFORE}\\s+$`).test(lead) || new RegExp(`^\\s+(?:${SQUARE}\\s+)?${FOE_AFTER}\\b`).test(rest) ? "opponent"
    : new RegExp(`\\b(?:${OWN})\\s+$`).test(lead) ? "player" : null;
  for (let m = rest.match(MORE); m; m = rest.match(MORE)) {
    items.push({ piece: WORD_TO_PIECE.get(m[2]), count: NUMBERS[m[1]] ?? 1 });
    rest = rest.slice(m[0].length);
  }
  return { items, owner };
}

/** The last piece named before `index` ("la dama se pierde", "the queen is lost", "die Dame verloren"). */
function objectBefore(text, index) {
  const m = text.slice(0, index).match(new RegExp(`(?:\\b(${NUMBER})\\s+)?(?:(${OWN})\\s+)?\\b(${PIECE})\\b(?:\\s+${SQUARE})?\\s+(?:(?:se|is|are|gets|was|were|zu)\\s+)?$`));
  return m ? { items: [{ piece: WORD_TO_PIECE.get(m[3]), count: NUMBERS[m[1]] ?? 1 }], owner: m[2] ? "player" : null } : null;
}

const STATE = [
  { re: new RegExp(`\\b(?:(${NUMBER})|un|una|a|an|one|ein|eine|einen)\\s+(${PIECE})\\s+(?:(?:de|of)\\s+)?(?:(menos|weniger|down|behind)|(mas|mehr|up|ahead))\\b`, "g"), n: 1, piece: 2, less: 3 },
  { re: new RegExp(`\\b(?:(down)|up)\\s+(?:(${NUMBER})|a|an|one)\\s+(${PIECE})\\b`, "g"), n: 2, piece: 3, less: 1 },
];

/**
 * Statements about material: { gain: true (the player ends up better), false (worse), null (unclear), items, level }.
 * level: "certain" (wins, loses), "loose" (hangs, could lose: a piece en prise is enough), "none" (denied).
 */
export function materialStatements(text, context) {
  const out = [];
  for (const clause of clauses(text)) {
    const clean = withoutInstruments(clause.text);
    for (const m of clean.matchAll(VERB)) {
      const before = clean.slice(0, m.index); const after = clean.slice(m.index + m[0].length);
      const participle = /^(?:gewonnen|verloren|gewinnen|verlieren|lost|won)$/.test(m[0]) || /\bse\s+$/.test(before);
      const object = objectsIn(after) ?? (participle ? objectBefore(clean, m.index) : null);
      if (!object) continue;
      const wins = Boolean(m[1]);
      let who = subjectAt(clause, m.index, context);
      const you = (value) => (context.you ? value : null);
      if (m[2] || SECOND_PERSON.test(m[0])) who = you("player");
      else if (/\bte\s+$/.test(before)) who = you(wins ? "opponent" : "player");
      else if (/\bte\s+(?:hac\w+|permit\w+|dej\w+)\s+$/.test(before)) who = you("player");
      let gain = who === null ? null : (who === "player") === wins;
      if (object.owner && context.you) gain = object.owner === "opponent";
      const level = NEGATED.test(before) ? "none" : m[4] || SOFT.test(before) ? "loose" : "certain";
      out.push({ gain, items: object.items, level });
    }
    for (const { re, n, piece, less } of STATE) for (const m of clean.matchAll(re)) {
      const before = clean.slice(0, m.index);
      const second = /\b(?:quedas|estas|tienes|vas|sales|acabas|terminas|you are|you're|bist|hast)\b[^,]*$/.test(before);
      const who = second ? (context.you ? "player" : null) : subjectAt(clause, m.index, context);
      out.push({ gain: who === null ? null : (who === "player") !== Boolean(m[less]), items: [{ piece: WORD_TO_PIECE.get(m[piece]), count: NUMBERS[m[n]] ?? 1 }], level: NEGATED.test(before) ? "none" : "certain" });
    }
  }
  return out;
}

const KING = [
  /\brey\b[^.;:]{0,30}\b(?:expuest|desprotegid|insegur|debil|abiert|vulnerable|desnud)/g,
  /\bking\b[^.;:]{0,30}\b(?:expos|unsafe|vulnerable|weak|open|bare|naked|unprotected)/g,
  /\bkonig\b[^.;:]{0,30}\b(?:ungeschutzt|offen|unsicher|schwach|exponiert|entbloß|nackt)/g,
];
/** Whose king is said to be exposed: "player", "opponent" or null when it does not say. */
export function kingStatements(text, context) {
  const out = [];
  for (const { text: t } of clauses(text)) for (const re of KING) for (const m of t.matchAll(re)) {
    const foe = new RegExp(`\\b${FOE_BEFORE}\\s+$`).test(t.slice(0, m.index)) || new RegExp(`^\\S+\\s+${FOE_AFTER}\\b`).test(m[0]);
    const own = new RegExp(`\\b(?:${OWN})\\s+$`).test(t.slice(0, m.index));
    out.push({ side: !context.you ? null : foe ? "opponent" : own ? "player" : null });
  }
  return out;
}

const MATE = /\b(?:jaque ?mate|mate|checkmates?|mates|mated|mating|matt)\b/g;
/** Who gives mate: "player", "opponent" or null when it does not say. */
export function mateStatements(text, context) {
  const out = [];
  for (const clause of clauses(text)) for (const m of clause.text.matchAll(MATE)) {
    const before = clause.text.slice(0, m.index); const after = clause.text.slice(m.index);
    const you = (value) => (context.you ? value : null);
    let by = subjectAt(clause, m.index, context);
    if (/\b(?:te (?:da|dan|dara|daran|daria|darian|hace|hacen)|recib\w+|te (?:puede|pueden) dar|you (?:get|are|were)|gets you|wirst|setzt dich)\s+(?:un\s+)?$/.test(before) || /^mates you\b/.test(after)) by = you("opponent");
    else if (/\b(?:das|dabas|darias|puedes dar|podias dar|podrias dar|tenias|tienes)\s+(?:un\s+)?$/.test(before)) by = you("player");
    out.push({ by });
  }
  return out;
}

const THREAT = [
  /\bamenaza(?:ba|s|n)?\b[^.;:]{0,15}\b(?:con |de )?(?:capturar|comer|tomar|ganar|dar jaque|atrapar)\b/g,
  /\bthreat(?:en|ens|ened|ening)?s?\b[^.;:]{0,15}\b(?:to )?(?:take|capture|win|trap|check|fork)\b/g,
  /\bdroh(?:t|te|en|st)\b[^.;:]{0,20}\b(?:schlagen|gewinnen|fangen|schach|gabel)/g,
];
/** Who threatens, and the pieces named as the target. */
export function threatStatements(text, context) {
  const out = [];
  for (const clause of clauses(text)) for (const re of THREAT) for (const m of clause.text.matchAll(re)) {
    const by = /^(?:amenazas|drohst)\b/.test(m[0]) ? (context.you ? "player" : null) : subjectAt(clause, m.index, context);
    out.push({ by, items: objectsIn(clause.text.slice(m.index + m[0].length))?.items ?? [] });
  }
  return out;
}

const FORK = [
  /\b(?:horquillas?|ataques? dobles?|dobles? ataques?|dobles? amenazas?|forks?|forked|forking|double attacks?|gabel|gabeln|doppelangriffe?)\b/,
  /\b(?:atac\w+|attack\w*|amenaz\w+|threaten\w*|greif\w+|bedroh\w+)\b[^.;:]{0,70}\b(?:a la vez|al mismo tiempo|simultaneamente|at once|at the same time|simultaneously|gleichzeitig|zugleich)\b/,
];
const PIN = [/\b(?:clava|clavas|clavan|clavar|clavando|clavad[oa]s?|pins?|pinned|pinning|fessel(?:t|n|st|ung|ungen)?|gefesselt\w*)\b/];
// A general habit ("Busca horquillas antes de mover") is not a statement about this position.
const ADVICE = /^\W*(?:antes de|busca|revisa|mira|comprueba|pregunta|recuerda|fijate|piensa|cuando|la proxima|en posiciones|siempre|before|always|look|check|ask|remember|next time|when|in positions|bevor|vor jedem|suche?|prufe?|frage?|achte|immer|denke?|wenn|beim nachsten)\b/;
const generalAdvice = (text) => (ADVICE.test(fold(text)) || /\?\s*$/.test(text)) && !strip(text).match(SAN);

function motif(patterns, text, context) {
  if (generalAdvice(text)) return [];
  const out = [];
  for (const clause of clauses(text)) {
    const hit = patterns.map((re) => clause.text.match(re)).find(Boolean); if (!hit) continue;
    const pieces = [...clause.text.matchAll(new RegExp(`\\b(${ANY_PIECE})\\b`, "g"))].map((m) => WORD_TO_PIECE.get(m[1])).filter((p) => !["piece", "material", "exchange"].includes(p));
    out.push({ by: subjectAt(clause, hit.index, context), pieces: [...new Set(pieces)] });
  }
  return out;
}
/** Two pieces attacked at once: who does it and the pieces named. */
export const forkStatements = (text, context) => motif(FORK, text, context);
/** Pins, with the pieces named. */
export const pinStatements = (text, context) => motif(PIN, text, context);
