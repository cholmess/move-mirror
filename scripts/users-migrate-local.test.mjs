import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrateLocal } from "./users-migrate-local.mjs";

describe("users:migrate-local", () => {
  it("moves per-user dirs, keeps shared ones and is idempotent", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mm-migrate-"));
    for (const name of ["games", "coach", "puzzles", "fase-2"]) mkdirSync(path.join(dir, name), { recursive: true });
    writeFileSync(path.join(dir, "games", "player-identity.json"), "{\"x\":1}");
    const first = migrateLocal(dir, { log: () => {} });
    expect(first.migrated.sort()).toEqual(["coach", "games"]);
    expect(readFileSync(path.join(dir, "users", "local", "games", "player-identity.json"), "utf8")).toBe("{\"x\":1}");
    expect(existsSync(path.join(dir, "games"))).toBe(false);
    expect(existsSync(path.join(dir, "puzzles"))).toBe(true);
    expect(existsSync(path.join(dir, "users", ".local-migrating"))).toBe(false);
    expect(migrateLocal(dir, { log: () => {} }).already).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
