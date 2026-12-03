import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "./app.mjs";

const SECRET = "x".repeat(40);
const PGN = (white, black, tc = "600") => `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.11.01"]
[White "${white}"]
[Black "${black}"]
[Result "1-0"]
[TimeControl "${tc}"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7 7. Qf3+ Ke6 8. Nc3 Nb4 9. O-O c6 10. d4 1-0
`;

let dir; let app; let base; let ana; let ben;

async function call(pathname, { cookie, method = "GET", body } = {}) {
  const res = await fetch(base + pathname, {
    method, redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed, headers: res.headers };
}

async function join(token) {
  const res = await call(`/join/${token}`);
  expect(res.status).toBe(302);
  const setCookie = res.headers.get("set-cookie");
  expect(setCookie).toMatch(/HttpOnly/);
  expect(setCookie).toMatch(/SameSite=Lax/);
  expect(setCookie).toMatch(/Secure/);
  return setCookie.split(";")[0];
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-pilot-"));
  app = createApp({
    root: dir, startEngine: false, log: {},
    env: { MOVE_MIRROR_MODE: "pilot", SESSION_SECRET: SECRET, MOVE_MIRROR_LLM: "off", ADMIN_USER_ID: "ana" },
  });
  await app.boot();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  const a = app.registry.add({ displayName: "Ana" });
  const b = app.registry.add({ displayName: "Ben" });
  ana = { id: a.user.id, cookie: await join(a.token), token: a.token };
  ben = { id: b.user.id, cookie: await join(b.token), token: b.token };
});

afterAll(async () => {
  await app.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

describe("pilot auth", () => {
  it("keeps /health public and rejects /api without a session", async () => {
    expect((await call("/health")).status).toBe(200);
    // No engine in this test: the strict check used by uptime monitors reports it.
    expect((await call("/health?strict=1")).status).toBe(503);
    expect((await call("/api/games")).status).toBe(401);
    expect((await call("/api/player-identity")).status).toBe(401);
    expect((await call("/api/games", { cookie: "mm_session=ana.1.forged" })).status).toBe(401);
  });

  it("rejects unknown and disabled invitations", async () => {
    expect((await call(`/join/${"a".repeat(32)}`)).status).toBe(403);
    const c = app.registry.add({ displayName: "Cleo" });
    const cookie = await join(c.token);
    expect((await call("/api/session", { cookie })).status).toBe(200);
    app.registry.setDisabled(c.user.id, true);
    expect((await call("/api/session", { cookie })).status).toBe(401);
    expect((await call(`/join/${c.token}`)).status).toBe(403);
  });

  it("stores only the token hash", () => {
    const stored = app.registry.list().find((u) => u.id === ana.id);
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(ana.token);
  });
});

describe("per-user isolation", () => {
  it("new users start without the cholmess21 seed", async () => {
    const identity = await call("/api/player-identity", { cookie: ana.cookie });
    expect(identity.status).toBe(200);
    expect(identity.body.chessComUsernames).toEqual([]);
  });

  it("keeps games, identity and daily sessions apart", async () => {
    await call("/api/player-identity", { cookie: ana.cookie, method: "PATCH", body: { displayName: "Ana", pgnNameAliases: ["AnaPlayer"] } });
    await call("/api/player-identity", { cookie: ben.cookie, method: "PATCH", body: { displayName: "Ben", pgnNameAliases: ["BenPlayer"] } });
    const imported = await call("/api/import/pgn-text", { cookie: ana.cookie, method: "POST", body: { text: PGN("AnaPlayer", "Rival") } });
    expect(imported.status).toBe(201);

    const anaGames = await call("/api/games", { cookie: ana.cookie });
    const benGames = await call("/api/games", { cookie: ben.cookie });
    expect(anaGames.body.games).toHaveLength(1);
    expect(benGames.body.games).toHaveLength(0);
    const gameId = anaGames.body.games[0].id;
    expect((await call(`/api/games/${gameId}`, { cookie: ben.cookie })).status).toBe(404);

    expect((await call("/api/player-identity", { cookie: ben.cookie })).body.displayName).toBe("Ben");
    expect((await call("/api/player-identity", { cookie: ana.cookie })).body.pgnNameAliases).toEqual(["AnaPlayer"]);

    const session = await call("/api/daily/session", { cookie: ana.cookie, method: "POST" });
    expect(session.status).toBe(201);
    expect((await call(`/api/daily/session/${session.body.id}`, { cookie: ana.cookie })).status).toBe(200);
    expect((await call(`/api/daily/session/${session.body.id}`, { cookie: ben.cookie })).status).not.toBe(200);
    expect(JSON.stringify((await call("/api/daily", { cookie: ben.cookie })).body)).not.toContain(session.body.id);
  });

  it("writes each user's data under data/users/<id>", () => {
    expect(app.getUserContext(ana.id).paths.games).toBe(path.join(dir, "data", "users", ana.id, "games"));
    expect(app.getUserContext(ben.id).paths.games).toBe(path.join(dir, "data", "users", ben.id, "games"));
  });

  it("applies the pilot policy to new users (5+3 is eligible)", async () => {
    const res = await call("/api/import/pgn-text", { cookie: ben.cookie, method: "POST", body: { text: PGN("BenPlayer", "Rival", "300+3") } });
    expect(res.status).toBe(201);
    const games = (await call("/api/games", { cookie: ben.cookie })).body.games;
    expect(games[0].eligibility.coachingEligible).toBe(true);
    expect(games[0].eligibility.coachingPolicyId).toBe("pilot-coaching-v1");
  });

  it("onboarding stores rating and pace, validates them and marks the user onboarded", async () => {
    const bad = await call("/api/player-identity", { cookie: ben.cookie, method: "PATCH", body: { approxRating: 9000 } });
    expect(bad.status).toBe(400);
    const ok = await call("/api/player-identity", { cookie: ben.cookie, method: "PATCH", body: { approxRating: 1650, usualTimeControl: "blitz" } });
    expect(ok.body).toMatchObject({ approxRating: 1650, usualTimeControl: "blitz", onboardedAt: null });
    expect(app.getUserContext(ben.id).ratingRange()).toEqual([1500, 1800]);
    const started = await call("/api/onboarding/import", { cookie: ben.cookie, method: "POST" });
    expect(started.status).toBe(202);
    expect(started.body.jobIds).toEqual([]);
    expect((await call("/api/player-identity", { cookie: ben.cookie })).body.onboardedAt).toBeTruthy();
    expect((await call("/api/player-identity", { cookie: ana.cookie })).body.onboardedAt).toBeNull();
  });

  it("does not offer the local-only transfer loop to pilot users", async () => {
    expect((await call("/api/transfer/state", { cookie: ana.cookie })).status).toBe(404);
  });
});
