/**
 * Register of positions seen across training modes (see shared/positions/seen.js). Most modes already keep the
 * positions they served, so the register reads them from there; the ones that do not (defense lab, general
 * exercises) are written under `seen` in the daily store. Post-game review and annotation are not counted: the
 * player chose that game, and its mistakes are meant to come back as drills.
 */
import { DAY_MS } from "../../shared/daily/srs.js";
import { SEEN_DAYS, latestSightings, positionKey, puzzleKey } from "../../shared/positions/seen.js";

export function createSeenRegister({ store, patternExposures = () => [], sparringSessions = () => [], now = () => Date.now() }) {
  function sightings(except) {
    const state = store.read();
    const byMode = {
      daily: () => Object.values(state.cards ?? {}).map((c) => ({ key: c.source === "puzzle" ? puzzleKey(c.puzzleId) : positionKey(c.fen), at: c.state?.lastReviewedAt })),
      calc: () => (state.calc?.sessions ?? []).flatMap((s) => s.positions)
        .map((p) => ({ key: p.puzzleId ? puzzleKey(p.puzzleId) : positionKey(p.fen), at: p.submittedAt ?? p.openedAt })),
      exam: () => (state.exam?.sessions ?? []).flatMap((s) => s.items).map((i) => ({ key: puzzleKey(i.puzzleId), at: i.servedAt })),
      patterns: () => patternExposures().map((e) => ({ key: e.positionKey, at: e.at })),
      sparring: () => sparringSessions().filter((s) => s.mode === "targeted_position").map((s) => ({ key: positionKey(s.startingFen), at: s.createdAt })),
      // Only positions from the player's games: the rest belong to the lesson.
      lessons: () => Object.values(state.lessons ?? {}).flatMap((l) => l.practice ?? []).filter((i) => i.own).map((i) => ({ key: positionKey(i.startFen), at: i.finishedAt ?? i.startedAt })),
      other: () => Object.entries(state.seen ?? {}).map(([key, at]) => ({ key, at })),
    };
    return Object.entries(byMode).filter(([mode]) => !except.includes(mode)).flatMap(([, read]) => read());
  }

  /** Map of key → last time seen, within the window. `except` leaves out modes with their own schedule. */
  function recent({ except = [] } = {}) {
    return latestSightings(sightings(except), now() - SEEN_DAYS * DAY_MS);
  }

  function mark(fen) {
    const at = new Date(now()).toISOString();
    store.mutate((s) => {
      const kept = Object.entries(s.seen ?? {}).filter(([, seenAt]) => Date.parse(seenAt) >= now() - SEEN_DAYS * DAY_MS);
      s.seen = { ...Object.fromEntries(kept), [positionKey(fen)]: at };
    });
  }

  return { recent, mark };
}
