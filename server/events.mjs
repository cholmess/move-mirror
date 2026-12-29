/**
 * Append-only pilot event log, one JSON object per line (`data/users/<id>/events.jsonl`).
 * Events carry no PGN, FEN or usernames: only types, ids, counts, statuses and token usage. The exceptions are
 * free text the user chose to send: explanation comments and "report a problem" texts.
 * Events with `auto: true` (the daily background sync) are not user activity.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const EVENT_TYPES = new Set([
  "session_started", "session_finished", "review_opened", "explanation_shown", "explanation_feedback", "import_finished",
  "games_synced", "problem_reported", "lesson_started", "lesson_phase",
]);

/** Sonnet 5.5 list prices, USD per million tokens. */
export const LLM_PRICE_PER_MTOK = { input: 2, output: 10 };

export function estimateCostUsd(inputTokens, outputTokens) {
  return (inputTokens * LLM_PRICE_PER_MTOK.input + outputTokens * LLM_PRICE_PER_MTOK.output) / 1_000_000;
}

export function createEventLog(file, { now = () => Date.now() } = {}) {
  function append(type, data = {}) {
    if (!EVENT_TYPES.has(type)) throw new Error(`unknown event ${type}`);
    mkdirSync(path.dirname(file), { recursive: true });
    const event = { type, at: new Date(now()).toISOString(), ...data };
    appendFileSync(file, JSON.stringify(event) + "\n");
    return event;
  }
  function read({ sinceMs = 0 } = {}) {
    if (!existsSync(file)) return [];
    const out = [];
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const event = JSON.parse(line);
        if (Date.parse(event.at) >= sinceMs) out.push(event);
      } catch { /* a torn last line after a crash is skipped */ }
    }
    return out;
  }
  /** Claude calls (not cache hits) made since local midnight UTC. */
  function llmCallsToday() {
    const start = new Date(now()); start.setUTCHours(0, 0, 0, 0);
    return read({ sinceMs: start.getTime() }).filter((e) => e.type === "explanation_shown" && e.apiCall).length;
  }
  return { append, read, llmCallsToday, file };
}

/** Per-user pilot summary over the last `days` days. */
export function summarizeEvents(events, { nowMs = Date.now(), days = 7 } = {}) {
  const since = nowMs - days * 86_400_000;
  const recent = events.filter((e) => Date.parse(e.at) >= since);
  const byUser = recent.filter((e) => !e.auto);
  const activeDays = new Set(byUser.map((e) => e.at.slice(0, 10)));
  const imports = recent.filter((e) => e.type === "import_finished");
  const finished = recent.filter((e) => e.type === "session_finished");
  const shown = recent.filter((e) => e.type === "explanation_shown");
  const apiCalls = shown.filter((e) => e.apiCall);
  const feedback = recent.filter((e) => e.type === "explanation_feedback");
  const inputTokens = apiCalls.reduce((n, e) => n + (e.inputTokens ?? 0), 0);
  const outputTokens = apiCalls.reduce((n, e) => n + (e.outputTokens ?? 0), 0);
  return {
    activeDays: activeDays.size,
    sessionsStarted: recent.filter((e) => e.type === "session_started").length,
    sessionsFinished: finished.length,
    minutes: Math.round(finished.reduce((n, e) => n + (e.durationMs ?? 0), 0) / 60_000),
    exercises: finished.reduce((n, e) => n + (e.exercises ?? 0), 0),
    reviewsOpened: recent.filter((e) => e.type === "review_opened").length,
    explanations: shown.length,
    apiCalls: apiCalls.length,
    rejectedRate: apiCalls.length ? apiCalls.filter((e) => e.status === "rejected").length / apiCalls.length : null,
    feedbackPositive: feedback.filter((e) => e.helpful === true).length,
    feedbackNegative: feedback.filter((e) => e.helpful === false).length,
    inputTokens, outputTokens,
    costUsd: Math.round(estimateCostUsd(inputTokens, outputTokens) * 10_000) / 10_000,
    lastSeen: events.filter((e) => !e.auto).at(-1)?.at ?? null,
    lastSyncAt: events.filter((e) => e.type === "games_synced").at(-1)?.at ?? null,
    apiErrors: shown.filter((e) => e.status === "api_error").length,
    importFailures: imports.filter((e) => e.status === "failed").length,
    problemsReported: recent.filter((e) => e.type === "problem_reported").length,
  };
}

/** "Report a problem" texts from every user, newest first. */
export function recentProblemReports(usersWithEvents, { nowMs = Date.now(), days = 14, limit = 50 } = {}) {
  const since = nowMs - days * 86_400_000;
  return usersWithEvents
    .flatMap(({ id, displayName, events }) => events
      .filter((e) => e.type === "problem_reported" && Date.parse(e.at) >= since)
      .map((e) => ({ userId: id, displayName, at: e.at, page: e.page ?? null, text: e.text })))
    .reverse() // later lines first when two reports share a millisecond (the sort is stable)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
