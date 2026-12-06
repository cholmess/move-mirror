export function createStrategyRouter(service) {
  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost"); const p = url.pathname;
    if (!p.startsWith("/api/strategy")) return false;
    const respond = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); return true; };
    try {
      if (p === "/api/strategy" && req.method === "GET") return respond(200, service.summary());
      const m = p.match(/^\/api\/strategy\/explain\/([A-Za-z0-9-]+)\/(\d+)$/);
      if (m && req.method === "POST") {
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > 4096) throw new Error("invalid_request"); chunks.push(c); }
        let input = {}; try { input = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Error("invalid_request"); }
        const locale = ["es", "en", "de"].includes(input.locale) ? input.locale : "en";
        return respond(200, await service.explainExample(m[1], Number(m[2]), locale));
      }
      return respond(404, { error: "not_found" });
    } catch (error) {
      return respond(400, { error: ["example_not_found", "invalid_request"].includes(error.message) ? error.message : "request_failed" });
    }
  };
}
