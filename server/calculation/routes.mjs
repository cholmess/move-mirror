const SAFE_ERRORS = ["session_not_found", "position_not_found", "position_not_graded", "invalid_line", "no_lines", "no_positions", "engine_unavailable", "invalid_request"];

export function createCalcRouter(service) {
  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost"); const p = url.pathname;
    if (!p.startsWith("/api/calc")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    async function body() {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16_384) throw new Error("invalid_request"); chunks.push(chunk); }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Error("invalid_request"); }
    }
    const locale = (l) => (["es", "en", "de"].includes(l) ? l : "en");
    try {
      if (p === "/api/calc" && req.method === "GET") return respond(200, service.overview());
      if (p === "/api/calc/session" && req.method === "POST") return respond(201, service.start());
      const m = p.match(/^\/api\/calc\/session\/([A-Za-z0-9-]+)(?:\/(finish)|\/(\d+)\/(open|parse|submit|coach))?$/);
      if (m) {
        if (!m[2] && !m[3] && req.method === "GET") return respond(200, service.view(m[1]));
        if (req.method === "POST") {
          const input = await body();
          if (m[2] === "finish") return respond(200, service.finish(m[1]));
          const index = Number(m[3]);
          if (m[4] === "open") return respond(200, service.open(m[1], index));
          if (m[4] === "parse") return respond(200, service.parse(m[1], index, input.text));
          if (m[4] === "submit") return respond(200, await service.submit(m[1], index, input));
          if (m[4] === "coach") return respond(200, await service.coach(m[1], index, locale(input.locale)));
        }
      }
      return respond(404, { error: "not_found" });
    } catch (error) {
      const code = SAFE_ERRORS.includes(error.message) ? error.message : "request_failed";
      return respond(400, { error: code, ...(Number.isInteger(error.line) ? { line: error.line } : {}) });
    }
  };
}
