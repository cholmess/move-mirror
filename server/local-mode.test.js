import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp, resolveMode } from "./app.mjs";

let dir; let app; let base;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-local-"));
  app = createApp({ root: dir, startEngine: false, log: {}, env: { MOVE_MIRROR_MODE: "local", MOVE_MIRROR_LLM: "off" } });
  await app.boot();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
afterAll(async () => { await app.shutdown(); rmSync(dir, { recursive: true, force: true }); });

describe("local mode", () => {
  it("needs no login and uses the legacy data layout until migrated", async () => {
    const res = await fetch(`${base}/api/player-identity`);
    expect(res.status).toBe(200);
    expect((await res.json()).chessComUsernames).toEqual(["cholmess21"]);
    expect(existsSync(path.join(dir, "data", "games", "player-identity.json"))).toBe(true);
    expect(app.getUserContext("local").paths.legacy).toBe(true);
    const session = await (await fetch(`${base}/api/session`)).json();
    expect(session).toMatchObject({ userId: "local", mode: "local" });
  });

  it("defaults to local outside production and pilot in production", () => {
    expect(resolveMode({})).toBe("local");
    expect(resolveMode({ NODE_ENV: "production" })).toBe("pilot");
    expect(() => createApp({ root: dir, startEngine: false, env: { MOVE_MIRROR_MODE: "pilot" } })).toThrow(/SESSION_SECRET/);
  });
});

describe("static serving", () => {
  it("serves dist with an index.html fallback and never leaks outside it", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "mm-static-"));
    mkdirSync(path.join(root, "dist", "assets"), { recursive: true });
    writeFileSync(path.join(root, "dist", "index.html"), "<html>shell</html>");
    writeFileSync(path.join(root, "dist", "assets", "app.js"), "console.log(1)");
    writeFileSync(path.join(root, "secret.txt"), "nope");
    const s = createApp({ root, startEngine: false, log: {}, env: { MOVE_MIRROR_MODE: "local", SERVE_STATIC: "1", MOVE_MIRROR_LLM: "off" } });
    await new Promise((r) => s.server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${s.server.address().port}`;
    expect(await (await fetch(`${url}/daily/session/abc`)).text()).toBe("<html>shell</html>");
    const asset = await fetch(`${url}/assets/app.js`);
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await fetch(`${url}/assets/missing.js`)).status).toBe(404);
    expect(await (await fetch(`${url}/..%2Fsecret.txt`)).text()).not.toContain("nope");
    expect((await fetch(`${url}/api/nothing`)).status).toBe(404);
    await s.shutdown();
    rmSync(root, { recursive: true, force: true });
  });
});
