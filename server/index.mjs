import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.ENGINE_PORT ?? process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");

const app = createApp({ root: ROOT });

await app.boot();
app.server.listen(PORT, HOST, () => {
  console.log(`MoveMirror (${app.mode}) http://${HOST}:${PORT}`);
});

async function shutdown() {
  await app.shutdown();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
