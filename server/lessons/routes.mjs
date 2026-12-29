const SAFE_ERRORS = ["lesson_not_found", "item_not_open", "item_finished", "item_open", "answer_first", "invalid_move", "no_hints", "test_not_open", "test_too_soon", "invalid_request"];

export function createLessonRouter(service) {
  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost"); const p = url.pathname;
    if (p !== "/api/lessons" && !p.startsWith("/api/lessons/")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    async function body() {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 4_096) throw new Error("invalid_request"); chunks.push(chunk); }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") ?? {}; } catch { throw new Error("invalid_request"); }
    }
    try {
      if (p === "/api/lessons" && req.method === "GET") return respond(200, service.overview());
      const m = p.match(/^\/api\/lessons\/([a-z-]+)(?:\/(start|step|skip|answer|move|hint|give-up|next|test))?$/);
      if (m) {
        const id = m[1];
        if (!m[2] && req.method === "GET") return respond(200, service.view(id));
        if (m[2] && req.method === "POST") {
          const input = await body();
          if (m[2] === "start") return respond(200, service.start(id));
          if (m[2] === "step") return respond(200, service.step(id, input.step));
          if (m[2] === "skip") return respond(200, service.skip(id));
          if (m[2] === "answer") return respond(200, service.answer(id, input.item, input.value));
          if (m[2] === "move") return respond(200, await service.playMove(id, input.item, input.uci));
          if (m[2] === "hint") return respond(200, service.hint(id, input.item));
          if (m[2] === "give-up") return respond(200, service.giveUp(id, input.item));
          if (m[2] === "next") return respond(200, service.next(id, input.item));
          if (m[2] === "test") return respond(200, service.startTest(id));
        }
      }
      return respond(404, { error: "not_found" });
    } catch (error) {
      const code = SAFE_ERRORS.includes(error.message) ? error.message : "request_failed";
      return respond(400, { error: code });
    }
  };
}
