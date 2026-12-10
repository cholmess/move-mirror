const SAFE_ERRORS = ["game_not_found", "ply_not_found", "invalid_alternative", "too_many_marks", "too_few_marks", "already_submitted",
  "not_submitted", "not_analysed", "engine_unavailable", "invalid_request"];

export function createAnnotationRouter(service) {
  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost"); const p = url.pathname;
    if (!p.startsWith("/api/annotate")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    async function body() {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 65_536) throw new Error("invalid_request"); chunks.push(chunk); }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Error("invalid_request"); }
    }
    const locale = (l) => (["es", "en", "de"].includes(l) ? l : "en");
    try {
      if (p === "/api/annotate" && req.method === "GET") return respond(200, service.list());
      const m = p.match(/^\/api\/annotate\/([A-Za-z0-9_:.-]+)(?:\/(save|parse|submit|coach))?$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        if (!m[2] && req.method === "GET") return respond(200, service.view(id));
        if (m[2] && req.method === "POST") {
          const input = await body();
          if (m[2] === "save") return respond(200, service.save(id, input));
          if (m[2] === "parse") return respond(200, service.parseAlternative(id, input.ply, input.text));
          if (m[2] === "submit") return respond(200, await service.submit(id, input));
          if (m[2] === "coach") return respond(200, await service.coach(id, locale(input.locale)));
        }
      }
      return respond(404, { error: "not_found" });
    } catch (error) {
      const code = SAFE_ERRORS.includes(error.message) ? error.message : "request_failed";
      return respond(400, { error: code, ...(Number.isInteger(error.ply) ? { ply: error.ply } : {}) });
    }
  };
}
