export function createOpeningsRouter(service) {
  return async function handle(req, res) {
    const p = new URL(req.url, "http://localhost").pathname;
    if (!p.startsWith("/api/openings")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    try {
      if (p === "/api/openings" && req.method === "GET") {
        // Lazy: opening the page evaluates games that are not done yet, in the engine queue's low-priority lane.
        if (service.needsUpdate() && !service.running()) service.update();
        return respond(200, service.summary());
      }
      if (p === "/api/openings/update" && req.method === "POST") { service.update(); return respond(202, service.summary()); }
      return respond(404, { error: "not_found" });
    } catch {
      return respond(400, { error: "request_failed" });
    }
  };
}
