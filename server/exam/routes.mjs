const SAFE_ERRORS = ["exam_not_found", "exam_finished", "exam_in_progress", "item_not_open", "invalid_level", "invalid_move", "move_in_progress", "cooldown", "no_puzzles", "no_defense", "engine_unavailable", "invalid_request"];

export function createExamRouter(service) {
  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost"); const p = url.pathname;
    if (!p.startsWith("/api/exam")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    async function body() {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 4_096) throw new Error("invalid_request"); chunks.push(chunk); }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Error("invalid_request"); }
    }
    try {
      if (p === "/api/exam" && req.method === "GET") return respond(200, service.overview());
      if (p === "/api/exam/session" && req.method === "POST") return respond(201, await service.start((await body()).level));
      const m = p.match(/^\/api\/exam\/session\/([A-Za-z0-9-]+)(?:\/(open|move|give-up|abandon))?$/);
      if (m) {
        if (!m[2] && req.method === "GET") return respond(200, service.view(m[1]));
        if (m[2] && req.method === "POST") {
          const input = await body();
          if (m[2] === "open") return respond(200, service.open(m[1]));
          if (m[2] === "move") return respond(200, await service.move(m[1], input.uci));
          if (m[2] === "give-up") return respond(200, service.giveUp(m[1]));
          if (m[2] === "abandon") return respond(200, service.abandon(m[1]));
        }
      }
      return respond(404, { error: "not_found" });
    } catch (error) {
      const code = SAFE_ERRORS.includes(error.message) ? error.message : "request_failed";
      return respond(400, { error: code });
    }
  };
}
