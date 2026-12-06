export const PEDAGOGY_VERSION = "personal-pedagogy-v1";

export const HYPOTHESIS_CATEGORIES = [
  "reply_search",
  "candidate_comparison",
  "calculation_depth",
  "consequence_evaluation",
  "concept_recognition",
  "strategic_planning",
  "insufficient_evidence",
];

const CONFIDENCE = ["low", "medium"];

export const PEDAGOGY_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["primaryHypothesis", "alternativeHypotheses", "teaching", "nextTest"],
  properties: {
    primaryHypothesis: {
      type: "object", additionalProperties: false,
      required: ["category", "statement", "confidence", "supportingEvidenceIds", "contradictingEvidenceIds"],
      properties: {
        category: { type: "string", enum: HYPOTHESIS_CATEGORIES },
        statement: { type: "string" },
        confidence: { type: "string", enum: CONFIDENCE },
        supportingEvidenceIds: { type: "array", items: { type: "string" } },
        contradictingEvidenceIds: { type: "array", items: { type: "string" } },
      },
    },
    alternativeHypotheses: {
      type: "array", maxItems: 2,
      items: {
        type: "object", additionalProperties: false, required: ["category", "statement"],
        properties: { category: { type: "string", enum: HYPOTHESIS_CATEGORIES }, statement: { type: "string" } },
      },
    },
    teaching: {
      type: "object", additionalProperties: false, required: ["objective", "explanation", "evidenceIds", "contrast"],
      properties: {
        objective: { type: "string" }, explanation: { type: "string" },
        evidenceIds: { type: "array", items: { type: "string" } },
        contrast: {
          type: "object", additionalProperties: false, required: ["worksWhen", "failsWhen", "evidenceIds"],
          properties: {
            worksWhen: { type: "string" }, failsWhen: { type: "string" },
            evidenceIds: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
    nextTest: {
      type: "object", additionalProperties: false, required: ["skill", "instruction", "successSignal"],
      properties: {
        skill: { type: "string", enum: HYPOTHESIS_CATEGORIES },
        instruction: { type: "string" }, successSignal: { type: "string" },
      },
    },
  },
};

function shortText(value, max) {
  return typeof value === "string" && value.trim().length >= 2 && value.trim().length <= max;
}

function evidenceIds(value, allowed, { min = 0 } = {}) {
  return Array.isArray(value)
    && value.length >= min
    && value.length <= 8
    && value.every((id) => typeof id === "string" && allowed.has(id));
}

/** Rejects ungrounded prose and deliberately excludes a high-confidence state. */
export function validatePedagogyOutput(value, evidence) {
  const facts = evidence.map((item) => typeof item === "string" ? { evidenceId: item, kind: null } : item);
  const allowed = new Set(facts.map((item) => item.evidenceId));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_pedagogy_output");
  const primary = value.primaryHypothesis;
  const teaching = value.teaching;
  const nextTest = value.nextTest;
  if (!primary || !HYPOTHESIS_CATEGORIES.includes(primary.category)
    || !shortText(primary.statement, 400) || !CONFIDENCE.includes(primary.confidence)
    || !evidenceIds(primary.supportingEvidenceIds, allowed, { min: 1 })
    || !evidenceIds(primary.contradictingEvidenceIds, allowed)) throw new Error("invalid_pedagogy_output");
  if (!Array.isArray(value.alternativeHypotheses) || value.alternativeHypotheses.length > 2
    || value.alternativeHypotheses.some((row) => !HYPOTHESIS_CATEGORIES.includes(row?.category) || !shortText(row?.statement, 300))) {
    throw new Error("invalid_pedagogy_output");
  }
  if (!teaching || !shortText(teaching.objective, 240) || !shortText(teaching.explanation, 800)
    || !evidenceIds(teaching.evidenceIds, allowed, { min: 1 })
    || !teaching.contrast || !shortText(teaching.contrast.worksWhen, 400)
    || !shortText(teaching.contrast.failsWhen, 400)
    || !evidenceIds(teaching.contrast.evidenceIds, allowed, { min: 2 })) throw new Error("invalid_pedagogy_output");
  const kinds = new Map(facts.map((item) => [item.evidenceId, item.kind]));
  if (facts.some((item) => item.kind === "comparable_non_error")) {
    const contrastKinds = teaching.contrast.evidenceIds.map((id) => kinds.get(id));
    const hasNonError = contrastKinds.includes("comparable_non_error");
    const hasError = contrastKinds.some((kind) => ["player_decision", "similar_error"].includes(kind));
    if (!hasNonError || !hasError) throw new Error("invalid_pedagogy_output");
  }
  if (!nextTest || !HYPOTHESIS_CATEGORIES.includes(nextTest.skill)
    || !shortText(nextTest.instruction, 400) || !shortText(nextTest.successSignal, 300)) throw new Error("invalid_pedagogy_output");
  return structuredClone(value);
}

/** Key of the diagnostic question, so the UI can show it in the player's language (patterns:pedagogy.questions). */
export function diagnosticQuestionKey(intervention, patternId = null) {
  if (patternId === "closed-center") return "closed";
  return ["search", "compare", "evaluate", "reinforce"].includes(intervention) ? intervention : "uncertain";
}

export function diagnosticQuestion(intervention, patternId = null) {
  if (patternId === "closed-center") {
    return "¿Qué ruptura de peones querías preparar, qué pieza necesitaba mejorar y qué contrajuego del rival revisaste antes de decidir?";
  }
  if (intervention === "search") return "¿Qué intentabas conseguir con tu jugada y qué respuestas del rival alcanzaste a revisar antes de decidir?";
  if (intervention === "compare") return "¿Por qué esperabas esa respuesta del rival y qué otras defensas llegaste a comparar?";
  if (intervention === "evaluate") return "Viste una respuesta fuerte. ¿Cómo evaluabas la posición al final de esa variante y qué consecuencia considerabas favorable para ti?";
  if (intervention === "reinforce") return "Tu jugada fue válida. ¿Qué señal de la posición te llevó a elegirla y qué respuesta rival estabas tratando de neutralizar?";
  return "¿Qué intentabas conseguir, qué respuesta esperabas del rival y cómo evaluabas la posición resultante?";
}

/** Rule-based diagnosis texts, used when Claude is off or fails. */
const FALLBACK_TEXT = {
  es: {
    search: ["Comprobar si buscas activamente la respuesta más exigente del rival.", "Antes de decidir, enumera los jaques, capturas y amenazas disponibles para el rival en la posición resultante."],
    compare: ["Comparar tu respuesta prevista con otras defensas legales y fuertes.", "Después de tu candidata, busca una segunda defensa rival antes de cerrar el cálculo."],
    evaluate: ["Separar el cálculo de la evaluación de la posición final.", "Al terminar la variante, compara material, seguridad del rey y actividad antes de decidir."],
    reinforce: ["Comprobar si el mismo criterio se mantiene en otra posición.", "Explica qué señal reconociste y vuelve a buscar la respuesta más exigente del rival."],
    uncertain: ["Recoger evidencia verificable antes de atribuir una causa.", "Repite el proceso en otra posición y explica la variante que calculaste."],
    alternative: "Las posiciones agrupadas podrían no compartir la misma causa.",
    worksWhen: "La candidata resiste la respuesta más exigente que pudiste verificar.",
    failsWhen: "La candidata depende de que el rival responda de una forma menos exigente.",
    closed: {
      objective: "Comprobar si construyes el plan desde la ruptura de peones, la peor pieza y el contrajuego rival.",
      instruction: "Antes de elegir una jugada, nombra la ruptura que buscas, mejora la pieza que debe apoyarla y verifica la ruptura o amenaza inmediata del rival.",
      alternatives: ["El plan puede no estar conectado con una ruptura viable y las piezas que deben apoyarla.", "Puede faltar reconocer qué rasgos del centro bloqueado determinan el plan."],
      worksWhen: "La jugada mejora una pieza relevante o prepara una ruptura viable sin ceder contrajuego inmediato.",
      failsWhen: "La jugada inicia actividad sin una ruptura concreta, deja una pieza fuera del plan o permite al rival abrir primero.",
    },
    statement: "La evidencia actual permite elegir qué comprobar, pero todavía no confirma por qué ocurrió el error.",
    successSignal: "Reconoce la exigencia de la posición sin ver el nombre del patrón ni recibir pistas.",
  },
  en: {
    search: ["Check whether you actively look for your opponent's most demanding reply.", "Before deciding, list the checks, captures and threats your opponent has in the resulting position."],
    compare: ["Compare the reply you expect with other legal, strong defences.", "After your candidate, look for a second defence for your opponent before you stop calculating."],
    evaluate: ["Keep the calculation apart from judging the final position.", "At the end of the line, compare material, king safety and activity before deciding."],
    reinforce: ["Check whether the same idea holds in another position.", "Say which sign you noticed and look again for your opponent's most demanding reply."],
    uncertain: ["Gather evidence you can check before naming a cause.", "Repeat the process in another position and explain the line you calculated."],
    alternative: "The grouped positions may not share the same cause.",
    worksWhen: "The candidate holds against the most demanding reply you could check.",
    failsWhen: "The candidate relies on your opponent replying less precisely.",
    closed: {
      objective: "Check whether you build your plan from the pawn break, your worst piece and your opponent's counterplay.",
      instruction: "Before choosing a move, name the break you want, improve the piece that must support it and check your opponent's immediate break or threat.",
      alternatives: ["The plan may not be tied to a workable break and the pieces that must support it.", "You may not yet recognise which features of the locked centre decide the plan."],
      worksWhen: "The move improves a relevant piece or prepares a workable break without giving immediate counterplay.",
      failsWhen: "The move starts action without a concrete break, leaves a piece out of the plan or lets your opponent open first.",
    },
    statement: "The evidence so far shows what to check, but does not yet confirm why the mistake happened.",
    successSignal: "Recognises what the position demands without seeing the pattern's name or getting hints.",
  },
  de: {
    search: ["Prüfen, ob du aktiv nach der stärksten Antwort des Gegners suchst.", "Zähle vor der Entscheidung die Schachs, Schlagzüge und Drohungen auf, die der Gegner in der entstehenden Stellung hat."],
    compare: ["Die erwartete Antwort mit anderen legalen, starken Verteidigungen vergleichen.", "Suche nach deinem Kandidatenzug eine zweite Verteidigung des Gegners, bevor du die Berechnung abschließt."],
    evaluate: ["Die Berechnung von der Bewertung der Endstellung trennen.", "Vergleiche am Ende der Variante Material, Königssicherheit und Aktivität, bevor du entscheidest."],
    reinforce: ["Prüfen, ob dieselbe Idee auch in einer anderen Stellung trägt.", "Sag, welches Signal du erkannt hast, und suche erneut die stärkste Antwort des Gegners."],
    uncertain: ["Überprüfbare Belege sammeln, bevor eine Ursache benannt wird.", "Wiederhole den Ablauf in einer anderen Stellung und erkläre die Variante, die du berechnet hast."],
    alternative: "Die zusammengefassten Stellungen haben vielleicht nicht dieselbe Ursache.",
    worksWhen: "Der Kandidatenzug hält der stärksten Antwort stand, die du prüfen konntest.",
    failsWhen: "Der Kandidatenzug setzt voraus, dass der Gegner weniger genau antwortet.",
    closed: {
      objective: "Prüfen, ob du deinen Plan vom Bauernhebel, deiner schlechtesten Figur und dem Gegenspiel des Gegners aus aufbaust.",
      instruction: "Nenne vor der Zugwahl den Hebel, den du anstrebst, verbessere die Figur, die ihn stützen muss, und prüfe den sofortigen Hebel oder die Drohung des Gegners.",
      alternatives: ["Der Plan ist vielleicht nicht mit einem tragfähigen Hebel und den stützenden Figuren verbunden.", "Vielleicht fehlt noch das Erkennen, welche Merkmale des geschlossenen Zentrums den Plan bestimmen."],
      worksWhen: "Der Zug verbessert eine wichtige Figur oder bereitet einen tragfähigen Hebel vor, ohne sofortiges Gegenspiel zuzulassen.",
      failsWhen: "Der Zug beginnt Aktivität ohne konkreten Hebel, lässt eine Figur außerhalb des Plans oder lässt den Gegner zuerst öffnen.",
    },
    statement: "Die bisherigen Belege zeigen, was zu prüfen ist, bestätigen aber noch nicht, warum der Fehler passiert ist.",
    successSignal: "Erkennt, was die Stellung verlangt, ohne den Namen des Musters zu sehen oder Hinweise zu bekommen.",
  },
};
const CATEGORY = { search: "reply_search", compare: "candidate_comparison", evaluate: "consequence_evaluation", reinforce: "insufficient_evidence", uncertain: "insufficient_evidence" };

export function fallbackPedagogy({ intervention, evidenceIds: ids, patternId = null, locale = "es" }) {
  const text = FALLBACK_TEXT[locale] ?? FALLBACK_TEXT.es;
  const first = ids[0];
  const contrast = ids.slice(0, 2);
  while (contrast.length < 2) contrast.push(first);
  const kind = CATEGORY[intervention] ? intervention : "uncertain";
  let category = CATEGORY[kind];
  let [objective, instruction] = text[kind];
  let alternatives = [{ category: "insufficient_evidence", statement: text.alternative }];
  let worksWhen = text.worksWhen;
  let failsWhen = text.failsWhen;
  if (patternId === "closed-center") {
    ({ objective, instruction, worksWhen, failsWhen } = text.closed);
    alternatives = [
      { category: "strategic_planning", statement: text.closed.alternatives[0] },
      { category: "concept_recognition", statement: text.closed.alternatives[1] },
    ];
  }
  return {
    primaryHypothesis: {
      category,
      statement: text.statement,
      confidence: "low",
      supportingEvidenceIds: [first],
      contradictingEvidenceIds: [],
    },
    alternativeHypotheses: alternatives,
    teaching: {
      objective,
      explanation: instruction,
      evidenceIds: [first],
      contrast: {
        worksWhen,
        failsWhen,
        evidenceIds: contrast,
      },
    },
    nextTest: { skill: category, instruction, successSignal: text.successSignal },
  };
}

export function applyHypothesisEvidence(hypothesis, evidence) {
  const next = structuredClone(hypothesis);
  next.observations ??= [];
  if (next.observations.some((row) => row.id === evidence.id)) return next;
  next.observations.push(evidence);
  const derived = deriveHypothesisEvidenceState(next);
  derived.updatedAt = evidence.at;
  return derived;
}

export function deriveHypothesisEvidenceState(hypothesis) {
  const next = structuredClone(hypothesis);
  next.observations ??= [];
  const support = next.observations.filter((row) => row.direction === "support").length;
  const contradict = next.observations.filter((row) => row.direction === "contradict").length;
  const directProbeSupport = next.observations.some((row) => row.source === "practice_probe" && row.direction === "support" && row.measurability === "direct");
  const realGameSupport = new Set(next.observations.filter((row) => row.source === "real_game" && row.direction === "support").map((row) => row.gameId)).size;
  next.confidence = contradict ? "low" : support >= 2 ? "medium" : "low";
  // Recurrence alone is insufficient: support needs a discriminating probe and
  // the same signature in two later, distinct real games.
  next.status = directProbeSupport && realGameSupport >= 2 && contradict === 0
    ? "supported"
    : contradict >= 2 ? "contradicted" : "tentative";
  return next;
}
