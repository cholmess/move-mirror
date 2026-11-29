#!/usr/bin/env node
/**
 * Pilot invitations.
 *   npm run users:add -- --name "Ana"      prints the one-time invitation link (the token is stored hashed)
 *   npm run users:list
 *   npm run users:disable -- --id ana      (--enable to undo)
 * PUBLIC_URL (or https://$DOMAIN) is used to print the link. MOVE_MIRROR_DATA_DIR overrides ./data.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createUserRegistry } from "../server/auth/users.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataRoot = process.env.MOVE_MIRROR_DATA_DIR ? path.resolve(ROOT, process.env.MOVE_MIRROR_DATA_DIR) : path.join(ROOT, "data");
const registry = createUserRegistry(path.join(dataRoot, "users.json"));
const [command, ...rest] = process.argv.slice(2);

function arg(name) {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

const publicUrl = (process.env.PUBLIC_URL ?? (process.env.DOMAIN ? `https://${process.env.DOMAIN}` : "http://localhost:8787")).replace(/\/$/, "");

try {
  if (command === "add") {
    const { user, token } = registry.add({ displayName: arg("name") });
    console.log(`Created ${user.id} (${user.displayName}).`);
    console.log(`Invitation link (shown once): ${publicUrl}/join/${token}`);
  } else if (command === "list") {
    const users = registry.list();
    if (!users.length) console.log("No users yet.");
    for (const u of users) console.log(`${u.id.padEnd(28)} ${u.disabled ? "disabled" : "active  "} ${u.createdAt}  ${u.displayName}`);
  } else if (command === "disable") {
    const id = arg("id");
    const user = registry.setDisabled(id, !rest.includes("--enable"));
    console.log(`${user.id} is now ${user.disabled ? "disabled" : "active"}.`);
  } else {
    console.error("Usage: users-admin.mjs add --name <name> | list | disable --id <id> [--enable]");
    process.exit(2);
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
