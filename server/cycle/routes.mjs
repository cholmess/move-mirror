const SAFE_ERRORS = ["cycle_active", "no_cycle", "review_not_due", "invalid_request"];

export function createCycleRouter(service) {
  return async function handle(req, res) {
    const p = new URL(req.url, "http://localhost").pathname;
    if (!p.startsWith("/api/cycle")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    async function body() {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 8_192) throw new Error("invalid_request"); chunks.push(chunk); }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Error("invalid_request"); }
    }
    try {
      if (p === "/api/cycle" && req.method === "GET") return respond(200, service.overview());
      if (p === "/api/cycle" && req.method === "POST") return respond(201, service.start(await body()));
      if (p === "/api/cycle/review" && req.method === "GET") return respond(200, service.review());
      if (p === "/api/cycle/review" && req.method === "POST") return respond(200, service.closeReview(await body()));
      if (p === "/api/cycle/end" && req.method === "POST") return respond(200, service.end());
      return respond(404, { error: "not_found" });
    } catch (error) {
      return respond(error.message === "cycle_active" ? 409 : 400, { error: SAFE_ERRORS.includes(error.message) ? error.message : "request_failed" });
    }
  };
}
