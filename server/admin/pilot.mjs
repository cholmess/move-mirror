/** Server-rendered pilot dashboard for ADMIN_USER_ID. No client bundle, no external assets. */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (v) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);
const num = (v) => (v === null || v === undefined ? "—" : String(v));
const usd = (v) => "$" + v.toFixed(3);

export function renderPilotAdmin(report) {
  const rows = report.users.map((u) => `<tr${u.disabled ? ' class="off"' : ""}>
    <th scope="row">${esc(u.displayName)}<br><small>${esc(u.id)}</small></th>
    <td>${u.activeDays}</td><td>${u.sessionsFinished}/${u.sessionsStarted}</td><td>${u.minutes}</td><td>${u.exercises}</td>
    <td>${u.reviewsOpened}</td>
    <td>${num(u.pieceLossPer100)}${u.pieceLossWeek ? `<br><small>${esc(u.pieceLossWeek)}</small>` : ""}</td>
    <td>${u.explanations} (${u.apiCalls} API)</td><td>${pct(u.rejectedRate)}</td>
    <td>${u.feedbackPositive} / ${u.feedbackNegative}</td>
    <td>${usd(u.costUsd)}</td><td>${u.llmCallsToday}/${report.llmDailyLimit}</td>
    <td><small>${esc(u.lastSeen ?? "—")}</small></td></tr>`).join("\n");
  const totalCost = report.users.reduce((n, u) => n + u.costUsd, 0);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>MoveMirror pilot</title>
<style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#1d1d1f;background:#fafafa}
table{border-collapse:collapse;width:100%;background:#fff}th,td{padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;vertical-align:top}
th[scope=row]{text-align:left}thead th{position:sticky;top:0;background:#f0f0f0;font-weight:600}small{color:#777}
tr.off{opacity:.5}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}table{background:#1a1a1a}thead th{background:#222}th,td{border-color:#333}}
</style></head><body>
<h1>Pilot — last 7 days</h1>
<p>Generated ${esc(report.generatedAt)} · ${report.users.length} users · estimated Claude cost ${usd(totalCost)} (Sonnet 5.5 at $2 / $10 per million input / output tokens)</p>
<table><thead><tr><th scope="col">User</th><th>Active days</th><th>Sessions done/started</th><th>Minutes</th><th>Exercises</th><th>Reviews</th>
<th>Pieces lost /100 decisions</th><th>Explanations</th><th>Rejected</th><th>Feedback +/−</th><th>Cost</th><th>LLM today</th><th>Last event</th></tr></thead>
<tbody>${rows || '<tr><td colspan="13">No users yet.</td></tr>'}</tbody></table>
<p><small>Pieces lost per 100 decisions comes from the latest week with analysed games (shared/daily/metrics.js). JSON: /api/admin/pilot</small></p>
</body></html>`;
}
