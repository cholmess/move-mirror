/**
 * Pilot user registry (`data/users.json`). Invitation-only: each user has a random token, and only its SHA-256
 * hash is stored. There are no passwords or accounts beyond this file.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LOCAL_USER_ID = "local";
const USER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function isValidUserId(id) {
  return typeof id === "string" && USER_ID.test(id);
}

function slug(name) {
  const base = String(name).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return base || "user";
}

export function createUserRegistry(file) {
  function read() {
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : parsed.users ?? [];
  }
  function write(users) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file + ".tmp", JSON.stringify({ users }, null, 2));
    renameSync(file + ".tmp", file);
  }

  function add({ displayName, note = "" }) {
    const name = String(displayName ?? "").trim().slice(0, 80);
    if (!name) throw new Error("display_name_empty");
    const cleanNote = String(note ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    const users = read();
    let id = slug(name);
    if (id === LOCAL_USER_ID) id = `${id}-1`;
    while (users.some((u) => u.id === id)) id = `${slug(name).slice(0, 18)}-${randomBytes(2).toString("hex")}`;
    const token = randomBytes(24).toString("base64url");
    const user = { id, displayName: name, tokenHash: hashToken(token), createdAt: new Date().toISOString(), disabled: false, ...(cleanNote ? { note: cleanNote } : {}) };
    write([...users, user]);
    return { user, token };
  }

  function setDisabled(id, disabled = true) {
    const users = read();
    const user = users.find((u) => u.id === id);
    if (!user) throw new Error("user_not_found");
    user.disabled = disabled;
    write(users);
    return user;
  }

  /** New invitation link for an existing user; the old link stops working. Open sessions are kept. */
  function rotateToken(id) {
    const users = read();
    const user = users.find((u) => u.id === id);
    if (!user) throw new Error("user_not_found");
    const token = randomBytes(24).toString("base64url");
    user.tokenHash = hashToken(token);
    user.linkRotatedAt = new Date().toISOString();
    write(users);
    return { user, token };
  }

  /** Removes a user from the list for good (their data is deleted separately). */
  function remove(id) {
    const users = read();
    const user = users.find((u) => u.id === id);
    if (!user) throw new Error("user_not_found");
    write(users.filter((u) => u.id !== id));
    return user;
  }

  function findByToken(token) {
    if (typeof token !== "string" || token.length < 16 || token.length > 128) return null;
    const hash = Buffer.from(hashToken(token), "hex");
    for (const user of read()) {
      const candidate = Buffer.from(user.tokenHash ?? "", "hex");
      if (candidate.length === hash.length && timingSafeEqual(candidate, hash)) return user.disabled ? null : user;
    }
    return null;
  }

  function get(id) {
    return read().find((u) => u.id === id) ?? null;
  }

  function isActive(id) {
    const user = get(id);
    return Boolean(user && !user.disabled);
  }

  return { list: read, add, setDisabled, rotateToken, remove, findByToken, get, isActive };
}
