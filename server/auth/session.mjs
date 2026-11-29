/**
 * Stateless session cookie: `<userId>.<issuedAtSeconds>.<hmac>` signed with SESSION_SECRET (HMAC-SHA256).
 * Revocation is by disabling the user in the registry, which every request checks.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "mm_session";
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 60;

function sign(secret, payload) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSessionValue(secret, userId, nowMs = Date.now()) {
  const payload = `${userId}.${Math.floor(nowMs / 1000)}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySessionValue(secret, value, nowMs = Date.now()) {
  if (!secret || typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, issued, mac] = parts;
  const expected = Buffer.from(sign(secret, `${userId}.${issued}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const age = nowMs / 1000 - Number(issued);
  if (!Number.isFinite(age) || age < -60 || age > SESSION_MAX_AGE_S) return null;
  return userId;
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key) out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function sessionCookieHeader(value, { secure = true } = {}) {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_S}${secure ? "; Secure" : ""}`;
}
