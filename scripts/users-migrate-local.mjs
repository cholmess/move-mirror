#!/usr/bin/env node
/**
 * Moves today's single-player data (data/games, data/patterns, ...) to data/users/local/.
 * Idempotent: a second run reports "already migrated". Shared data (puzzles, fase-2, defense, engine and
 * explanation caches) stays where it is. The move is staged in data/users/.local-migrating and only becomes
 * visible as data/users/local once every directory has moved, so the server never sees half a migration.
 */
import { existsSync, mkdirSync, renameSync, readdirSync, rmdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PER_USER_DIRS = ["games", "transfer", "patterns", "sparring", "validation", "coach", "daily"];

export function migrateLocal(dataRoot, { log = console.log } = {}) {
  const target = path.join(dataRoot, "users", "local");
  const staging = path.join(dataRoot, "users", ".local-migrating");
  const pending = PER_USER_DIRS.filter((name) => existsSync(path.join(dataRoot, name)));

  if (existsSync(target)) {
    if (pending.length) throw new Error(`data/users/local exists but legacy dirs remain: ${pending.join(", ")}. Resolve by hand.`);
    log("Already migrated: data/users/local exists.");
    return { migrated: [], already: true };
  }
  mkdirSync(staging, { recursive: true });
  for (const name of pending) {
    if (existsSync(path.join(staging, name))) throw new Error(`staging already has ${name}; inspect data/users/.local-migrating`);
  }
  // Resume an interrupted run: whatever already sits in staging counts as moved.
  const moved = readdirSync(staging);
  for (const name of pending) {
    renameSync(path.join(dataRoot, name), path.join(staging, name));
    moved.push(name);
    log(`moved data/${name} -> data/users/local/${name}`);
  }
  renameSync(staging, target);
  log(moved.length ? `Done: ${moved.length} directories migrated.` : "Nothing to migrate; created an empty data/users/local.");
  return { migrated: moved, already: false };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dataRoot = process.env.MOVE_MIRROR_DATA_DIR ? path.resolve(ROOT, process.env.MOVE_MIRROR_DATA_DIR) : path.join(ROOT, "data");
  try { migrateLocal(dataRoot); } catch (error) { console.error(`Error: ${error.message}`); process.exit(1); }
}
