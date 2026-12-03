import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "./app.mjs";

const DAY = 86_400_000;
const HOUR = 3_600_000;
let dir; let app;
const lichessCalls = [];

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-autosync-"));
  const importDeps = {
    async fetchLichessGames(username, query) {
      lichessCalls.push({ username, ...query });
      return { text: "", complete: true };
    },
    async fetchText() { throw new Error("chess.com not used here"); },
  };
  app = createApp({ root: dir, startEngine: false, log: {}, env: { MOVE_MIRROR_MODE: "pilot", SESSION_SECRET: "s".repeat(40) }, importDeps });
  await app.boot();
});

afterAll(async () => { await app.shutdown(); rmSync(dir, { recursive: true, force: true }); });

function onboard(name, { lichess = [name.toLowerCase()], onboardedAt } = {}) {
  const { user } = app.registry.add({ displayName: name });
  const ctx = app.getUserContext(user.id);
  ctx.gamesStore.writeIdentity({ lichessUsernames: lichess });
  if (onboardedAt) ctx.gamesStore.markOnboarded(onboardedAt);
  return { id: user.id, ctx };
}

describe("automatic sync of new games", () => {
  it("syncs onboarded users once per period, with a 7-day window, and skips the rest", async () => {
    const now = Date.now();
    const old = onboard("Olga", { onboardedAt: new Date(now - 2 * DAY).toISOString() });
    const fresh = onboard("Fede", { onboardedAt: new Date(now - HOUR).toISOString() });
    onboard("Nina"); // never finished onboarding
    const blocked = onboard("Bea", { onboardedAt: new Date(now - 3 * DAY).toISOString() });
    app.registry.setDisabled(blocked.id, true);

    expect(await app.runAutoSync(now)).toEqual([old.id]);
    const week = new Date(now - 7 * DAY).toISOString().slice(0, 10);
    expect(lichessCalls.map((c) => [c.username, c.from])).toEqual([["olga", week]]);
    const synced = old.ctx.events.read().filter((e) => e.type === "games_synced");
    expect(synced).toHaveLength(1);
    expect(synced[0]).toMatchObject({ trigger: "auto", accounts: 1, newGames: 0, failed: 0 });
    expect(old.ctx.dailyService.overview().lastSyncAt).toBe(synced[0].at);

    // An hour later nobody is due; a day later both onboarded users are.
    expect(await app.runAutoSync(now + HOUR)).toEqual([]);
    expect(await app.runAutoSync(now + 25 * HOUR)).toEqual([old.id, fresh.id]);
  });
});
