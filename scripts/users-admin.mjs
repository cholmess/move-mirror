#!/usr/bin/env node
/**
 * Pilot invitations.
 *   npm run users:add -- --name "Ana" [--note "ana@mail.com"]   prints the one-time invitation link (the token is stored hashed)
 *   npm run users:list
 *   npm run users:disable -- --id ana      (--enable to undo)
 *   npm run users:link -- --id ana         new invitation link; the old one stops working
 *   npm run users:delete -- --id ana --yes removes the user and data/users/ana (prefer the button in /admin/pilot,
 *                                          which also drops the running app's copy; after this command, restart the app)
 * The same list can be managed in the browser at /admin/pilot (ADMIN_USER_ID only).
 * PUBLIC_URL (or https://$DOMAIN) is used to print the link. MOVE_MIRROR_DATA_DIR overrides ./data.
 */
import { rmSync } from "node:fs";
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
    const { user, token } = registry.add({ displayName: arg("name"), note: arg("note") });
    console.log(`Created ${user.id} (${user.displayName}).`);
    console.log(`Invitation link (shown once): ${publicUrl}/join/${token}`);
  } else if (command === "list") {
    const users = registry.list();
    if (!users.length) console.log("No users yet.");
    for (const u of users) console.log(`${u.id.padEnd(28)} ${u.disabled ? "disabled" : "active  "} ${u.createdAt}  ${u.displayName}${u.note ? `  (${u.note})` : ""}`);
  } else if (command === "disable") {
    const id = arg("id");
    const user = registry.setDisabled(id, !rest.includes("--enable"));
    console.log(`${user.id} is now ${user.disabled ? "disabled" : "active"}.`);
  } else if (command === "link") {
    const { user, token } = registry.rotateToken(arg("id"));
    console.log(`New invitation link for ${user.id} (old link no longer works): ${publicUrl}/join/${token}`);
  } else if (command === "delete") {
    const id = arg("id");
    if (!/^[a-z0-9-]{1,40}$/.test(id ?? "") || id === "local") throw new Error("invalid id");
    if (!rest.includes("--yes")) throw new Error(`this deletes ${id} and all their data; run again with --yes`);
    registry.remove(id);
    rmSync(path.join(dataRoot, "users", id), { recursive: true, force: true });
    console.log(`Deleted ${id} and data/users/${id}. Restart the app (docker compose restart app). Backups age out on their own.`);
  } else {
    console.error("Usage: users-admin.mjs add --name <name> [--note <text>] | list | disable --id <id> [--enable] | link --id <id> | delete --id <id> --yes");
    process.exit(2);
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
