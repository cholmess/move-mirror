import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "./app.mjs";

const SECRET = "z".repeat(40);
const DAY = 86_400_000;
let dir; let app; let base; let cookie; let userId;
const lichessCalls = [];
const chessComUrls = [];

function chessComGame(daysAgo, n) {
  const end = Math.floor((Date.now() - daysAgo * DAY) / 1000);
  const at = new Date(end * 1000).toISOString();
  const tags = `[Event "Live Chess"]\n[Site "Chess.com"]\n[Link "https://www.chess.com/game/live/${1000 + n}"]\n[UTCDate "${at.slice(0, 10).replaceAll("-", ".")}"]\n[UTCTime "${at.slice(11, 19)}"]\n[White "tess"]\n[Black "rival${n}"]\n[Result "1-0"]\n[TimeControl "600"]`;
  const white = ["a3", "a4", "b3", "b4", "c3", "c4", "d3", "d4", "e3", "e4", "f3", "f4", "g3", "g4", "h3", "h4", "Na3", "Nc3", "Nf3", "Nh3"][n % 20];
  const black = ["a6", "b6", "c6"][Math.floor(n / 20)];
  return { rules: "chess", end_time: end, pgn: `${tags}\n\n1. ${white} ${black} 1-0` };
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-onboarding-"));
  const month = new Date().toISOString().slice(0, 7).replace("-", "/");
  const importDeps = {
    async fetchLichessGames(username, query) {
      lichessCalls.push({ username, ...query });
      return { text: "", complete: true };
    },
    async fetchText(url) {
      chessComUrls.push(url);
      if (url.endsWith("/archives")) return { json: { archives: [`https://api.chess.com/pub/player/tess/games/${month}`] }, sha256: "a" };
      return { json: { games: Array.from({ length: 60 }, (_, i) => chessComGame(i * 0.2, i)) }, sha256: "b" };
    },
  };
  app = createApp({ root: dir, startEngine: false, log: {}, env: { MOVE_MIRROR_MODE: "pilot", SESSION_SECRET: SECRET }, importDeps });
  const added = app.registry.add({ displayName: "Tess" });
  userId = added.user.id;
  await app.boot();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  const res = await fetch(`${base}/join/${added.token}`, { redirect: "manual" });
  cookie = res.headers.get("set-cookie").split(";")[0];
});

afterAll(async () => { await app.shutdown(); rmSync(dir, { recursive: true, force: true }); });

const call = (p, init = {}) => fetch(base + p, { ...init, headers: { cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } });

describe("onboarding import", () => {
  it("imports 30 days / 50 games first, then the rest of 90 days in the background", async () => {
    await call("/api/player-identity", { method: "PATCH", body: JSON.stringify({ chessComUsernames: ["tess"], lichessUsernames: ["tess"] }) });
    const started = await (await call("/api/onboarding/import", { method: "POST" })).json();
    expect(started.jobIds).toHaveLength(2);
    expect(started.maxGames).toBe(50);
    const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
    expect(started.from).toBe(day(30));
    expect(started.backgroundFrom).toBe(day(90));

    await app.getUserContext(userId).onboardingDone();
    expect(lichessCalls).toEqual([
      { username: "tess", from: day(30), to: undefined, max: 50 },
      { username: "tess", from: day(90), to: undefined, max: null },
    ]);
    const jobs = app.getUserContext(userId).gamesStore.listJobs();
    const quickChessCom = jobs.find((j) => started.jobIds.includes(j.id) && j.sourceType === "chess_com");
    expect(quickChessCom.summary.newCanonicalGames).toBe(50);
    const backgroundChessCom = jobs.filter((j) => j.sourceType === "chess_com" && j.id !== quickChessCom.id);
    expect(backgroundChessCom).toHaveLength(1);
    expect(backgroundChessCom[0].summary.newCanonicalGames).toBe(10);
  });
});
