import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "./app.mjs";
import { estimateCostUsd, summarizeEvents } from "./events.mjs";

const SECRET = "y".repeat(40);
let dir; let app; let base; let admin; let tester; let apiCalls = 0;

const fakeExplain = {
  model: "claude-sonnet-5-5",
  cached: () => null,
  status: () => "ready",
  async explain() {
    apiCalls += 1;
    return { status: apiCalls === 2 ? "rejected" : "ok", text: "x", model: "claude-sonnet-5-5", cached: false, usage: { inputTokens: 1000, outputTokens: 100 } };
  },
};

async function call(pathname, { cookie, method = "GET", body } = {}) {
  const res = await fetch(base + pathname, {
    method, redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed, headers: res.headers };
}

async function join(token) {
  return (await call(`/join/${token}`)).headers.get("set-cookie").split(";")[0];
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-metrics-"));
  const env = { MOVE_MIRROR_MODE: "pilot", SESSION_SECRET: SECRET, MOVE_MIRROR_LLM_DAILY_LIMIT: "3" };
  app = createApp({ root: dir, startEngine: false, log: {}, env, explainService: fakeExplain });
  const a = app.registry.add({ displayName: "Admin" });
  const t = app.registry.add({ displayName: "Tess" });
  env.ADMIN_USER_ID = a.user.id;
  // ADMIN_USER_ID is read at creation, so build the app again with it set.
  app = createApp({ root: dir, startEngine: false, log: {}, env, explainService: fakeExplain });
  await app.boot();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  admin = { id: a.user.id, cookie: await join(a.token) };
  tester = { id: t.user.id, cookie: await join(t.token) };
});

afterAll(async () => { await app.shutdown(); rmSync(dir, { recursive: true, force: true }); });

describe("pilot measurement", () => {
  it("logs session start and finish once", async () => {
    const started = await call("/api/daily/session", { cookie: tester.cookie, method: "POST" });
    await call("/api/daily/session", { cookie: tester.cookie, method: "POST" });
    await call(`/api/daily/session/${started.body.id}/finish`, { cookie: tester.cookie, method: "POST" });
    await call(`/api/daily/session/${started.body.id}/finish`, { cookie: tester.cookie, method: "POST" });
    const events = app.getUserContext(tester.id).events.read();
    expect(events.filter((e) => e.type === "session_started")).toHaveLength(1);
    expect(events.filter((e) => e.type === "session_finished")).toHaveLength(1);
    expect(app.getUserContext(admin.id).events.read()).toHaveLength(0);
  });

  it("caps Claude calls per user per day and logs status and tokens", async () => {
    const ctx = app.getUserContext(tester.id);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await ctx.explain.explain({ facts: { i }, locale: "en", kind: "refutation" }));
    expect(results.map((r) => r.status)).toEqual(["ok", "rejected", "ok", "daily_limit"]);
    expect(apiCalls).toBe(3);
    expect(results[0].usage).toBeUndefined();
    const shown = ctx.events.read().filter((e) => e.type === "explanation_shown");
    expect(shown[0]).toMatchObject({ status: "ok", apiCall: true, inputTokens: 1000, outputTokens: 100, model: "claude-sonnet-5-5" });
    expect(shown[3]).toMatchObject({ status: "daily_limit", apiCall: false });

    const fb = await call("/api/feedback/explanation", { cookie: tester.cookie, method: "POST", body: { explanationId: results[0].explanationId, helpful: false, comment: "too\nvague" } });
    expect(fb.status).toBe(201);
    expect(ctx.events.read().at(-1)).toMatchObject({ type: "explanation_feedback", helpful: false, comment: "too vague" });
    expect((await call("/api/feedback/explanation", { cookie: tester.cookie, method: "POST", body: { explanationId: "x", helpful: true } })).status).toBe(400);
  });

  it("serves the admin panel only to ADMIN_USER_ID", async () => {
    expect((await call("/admin/pilot")).status).toBe(401);
    expect((await call("/admin/pilot", { cookie: tester.cookie })).status).toBe(403);
    expect((await call("/api/admin/pilot", { cookie: tester.cookie })).status).toBe(403);
    const page = await call("/admin/pilot", { cookie: admin.cookie });
    expect(page.status).toBe(200);
    expect(page.body).toContain("Tess");
    const report = (await call("/api/admin/pilot", { cookie: admin.cookie })).body;
    const tess = report.users.find((u) => u.id === tester.id);
    expect(tess).toMatchObject({ sessionsStarted: 1, sessionsFinished: 1, apiCalls: 3, feedbackNegative: 1, llmCallsToday: 3 });
    expect(tess.rejectedRate).toBeCloseTo(1 / 3);
    expect(tess.costUsd).toBeCloseTo(estimateCostUsd(3000, 300));
  });

  it("collects problem reports with their page and shows them to the admin", async () => {
    const sent = await call("/api/feedback/problem", { cookie: tester.cookie, method: "POST", body: { text: "  The board froze <b>here</b> ", page: "/daily/session/abc" } });
    expect(sent.status).toBe(201);
    expect((await call("/api/feedback/problem", { cookie: tester.cookie, method: "POST", body: { text: "   " } })).status).toBe(400);
    expect((await call("/api/feedback/problem", { method: "POST", body: { text: "anon" } })).status).toBe(401);
    // A page that is not a plain app path is dropped, the text is kept.
    await call("/api/feedback/problem", { cookie: tester.cookie, method: "POST", body: { text: "second", page: "javascript:alert(1)" } });
    const report = (await call("/api/admin/pilot", { cookie: admin.cookie })).body;
    expect(report.problemReports.slice(0, 2)).toMatchObject([
      { userId: tester.id, displayName: "Tess", page: null, text: "second" },
      { userId: tester.id, page: "/daily/session/abc", text: "The board froze <b>here</b>" },
    ]);
    expect(report.users.find((u) => u.id === tester.id).problemsReported).toBe(2);
    const page = await call("/admin/pilot", { cookie: admin.cookie });
    expect(page.body).toContain("The board froze &lt;b&gt;here&lt;/b&gt;");
  });

  it("does not count the automatic sync as activity, and counts failures", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const summary = summarizeEvents([
      { type: "session_started", at: "2026-12-01T10:00:00.000Z" },
      { type: "import_finished", at: "2026-12-02T03:00:00.000Z", status: "failed", auto: true },
      { type: "games_synced", at: "2026-12-02T03:00:01.000Z", trigger: "auto", auto: true, failed: 1 },
      { type: "explanation_shown", at: "2026-12-01T10:01:00.000Z", status: "api_error", apiCall: true },
    ], { nowMs: now });
    expect(summary).toMatchObject({ activeDays: 1, lastSeen: "2026-12-01T10:01:00.000Z", lastSyncAt: "2026-12-02T03:00:01.000Z", apiErrors: 1, importFailures: 1 });
  });

  it("prices tokens at Sonnet 5.5 rates", () => {
    expect(estimateCostUsd(1_000_000, 1_000_000)).toBe(12);
    expect(summarizeEvents([]).rejectedRate).toBeNull();
  });
});

describe("authorized users list in the admin panel", () => {
  async function post(pathname, { cookie, form = {}, origin, headers = {} } = {}) {
    return fetch(base + pathname, {
      method: "POST", redirect: "manual",
      headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}), ...headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  }

  it("only the admin can change the list, and only from the same site", async () => {
    expect((await post("/admin/pilot/users", { form: { name: "X" } })).status).toBe(401);
    expect((await post("/admin/pilot/users", { cookie: tester.cookie, form: { name: "X" } })).status).toBe(403);
    expect((await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "X" }, origin: "https://evil.example" })).status).toBe(403);
    expect(app.registry.list().some((u) => u.displayName === "X")).toBe(false);
  });

  it("adds a user with a one-time link, blocks, allows and replaces the link", async () => {
    const res = await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "Nora", note: "nora@example.com" }, origin: base });
    expect(res.status).toBe(200);
    const html = await res.text();
    const token = html.match(/\/join\/([A-Za-z0-9_-]{16,128})/)[1];
    const nora = app.registry.list().find((u) => u.displayName === "Nora");
    expect(nora).toMatchObject({ note: "nora@example.com", disabled: false });
    expect(JSON.stringify(app.registry.list())).not.toContain(token);

    const page = await call("/admin/pilot", { cookie: admin.cookie });
    expect(page.body).toContain("Authorized users");
    expect(page.body).toContain("nora@example.com");

    const cookie = await join(token);
    expect((await call("/api/session", { cookie })).status).toBe(200);

    expect((await post(`/admin/pilot/users/${nora.id}/disable`, { cookie: admin.cookie })).status).toBe(303);
    expect((await call("/api/session", { cookie })).status).toBe(401);
    expect((await call(`/join/${token}`)).status).toBe(403);

    await post(`/admin/pilot/users/${nora.id}/enable`, { cookie: admin.cookie });
    expect((await call("/api/session", { cookie })).status).toBe(200);

    const rotated = await (await post(`/admin/pilot/users/${nora.id}/link`, { cookie: admin.cookie })).text();
    const newToken = rotated.match(/\/join\/([A-Za-z0-9_-]{16,128})/)[1];
    expect(newToken).not.toBe(token);
    expect((await call(`/join/${token}`)).status).toBe(403);
    expect((await call(`/join/${newToken}`)).status).toBe(302);
  });

  it("deletes a user and their data only when the admin types the id", async () => {
    const added = app.registry.add({ displayName: "Dora" });
    const cookie = await join(added.token);
    await call("/api/feedback/problem", { cookie, method: "POST", body: { text: "hello" } });
    const userDir = path.join(dir, "data/users", added.user.id);
    expect(existsSync(userDir)).toBe(true);

    expect((await post(`/admin/pilot/users/${added.user.id}/delete`, { cookie: admin.cookie, form: { confirm: "nope" } })).status).toBe(400);
    expect((await post(`/admin/pilot/users/${admin.id}/delete`, { cookie: admin.cookie, form: { confirm: admin.id } })).status).toBe(400);
    expect((await post(`/admin/pilot/users/${added.user.id}/delete`, { cookie: tester.cookie, form: { confirm: added.user.id } })).status).toBe(403);
    expect(existsSync(userDir)).toBe(true);

    expect((await post(`/admin/pilot/users/${added.user.id}/delete`, { cookie: admin.cookie, form: { confirm: added.user.id } })).status).toBe(303);
    expect(existsSync(userDir)).toBe(false);
    expect(app.registry.get(added.user.id)).toBeNull();
    expect((await call("/api/session", { cookie })).status).toBe(401);
    expect((await call(`/join/${added.token}`)).status).toBe(403);
    const report = (await call("/api/admin/pilot", { cookie: admin.cookie })).body;
    expect(report.problemReports.some((r) => r.userId === added.user.id)).toBe(false);
  });

  it("accepts a real browser form POST under Referrer-Policy no-referrer (Origin: null)", async () => {
    const res = await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "Olga" }, origin: "null", headers: { "sec-fetch-site": "same-origin" } });
    expect(res.status).toBe(200);
    const noFetchMeta = await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "Pia" }, origin: "null" });
    expect(noFetchMeta.status).toBe(200);
    const crossSite = await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "Evil" }, origin: "null", headers: { "sec-fetch-site": "cross-site" } });
    expect(crossSite.status).toBe(403);
    expect(app.registry.list().some((u) => u.displayName === "Evil")).toBe(false);
  });

  it("escapes names and notes", async () => {
    await post("/admin/pilot/users", { cookie: admin.cookie, form: { name: "<script>x</script>", note: "<b>n</b>" } });
    const page = await call("/admin/pilot", { cookie: admin.cookie });
    expect(page.body).not.toContain("<script>x</script>");
    expect(page.body).toContain("&lt;script&gt;");
  });
});
