export function createContextsRouter(service) {
  return async function handle(req, res) {
    const p = new URL(req.url, "http://localhost").pathname;
    if (!p.startsWith("/api/contexts")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    try {
      if (p === "/api/contexts" && req.method === "GET") return respond(200, service.summary());
      return respond(404, { error: "not_found" });
    } catch {
      return respond(400, { error: "request_failed" });
    }
  };
}
