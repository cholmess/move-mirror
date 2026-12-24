import { Chess } from "chess.js";

export function createPositionsRouter(seen) {
  return async function handle(req, res) {
    if (new URL(req.url, "http://localhost").pathname !== "/api/positions/seen") return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    if (req.method === "GET") return respond(200, { keys: [...seen.recent()].sort((a, b) => a[1] - b[1]).map(([key]) => key) });
    if (req.method !== "POST") return respond(404, { error: "not_found" });
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 1_024) throw new Error("invalid_request"); chunks.push(chunk); }
      const { fen } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      new Chess(fen); // Rejects anything that is not a position.
      seen.mark(fen);
      return respond(200, { ok: true });
    } catch { return respond(400, { error: "invalid_request" }); }
  };
}
