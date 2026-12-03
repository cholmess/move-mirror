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
    <td${u.apiErrors + u.importFailures ? ' class="bad"' : ""}>${u.apiErrors} / ${u.importFailures}</td>
    <td>${u.problemsReported}</td>
    <td><small>${esc(u.lastSyncAt ?? "—")}</small></td>
    <td><small>${esc(u.lastSeen ?? "—")}</small></td></tr>`).join("\n");
  const totalCost = report.users.reduce((n, u) => n + u.costUsd, 0);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>MoveMirror pilot</title>
<style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#1d1d1f;background:#fafafa}
table{border-collapse:collapse;width:100%;background:#fff}th,td{padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;vertical-align:top}
th[scope=row]{text-align:left}thead th{position:sticky;top:0;background:#f0f0f0;font-weight:600}small{color:#777}
tr.off{opacity:.5}td.bad{color:#c62828;font-weight:600}.reports td,.reports th{text-align:left}.reports td.text{white-space:pre-wrap;max-width:40em}form.inline{display:inline;margin:0}button{font:inherit;padding:3px 10px;cursor:pointer}
.add{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.add input{font:inherit;padding:4px 8px}.users td,.users th{text-align:left}
form.del input{font:inherit;padding:2px 6px;margin-left:8px}.link{font:13px ui-monospace,monospace;word-break:break-all;padding:12px;background:#fff;border:1px solid #ccc;user-select:all}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}table{background:#1a1a1a}thead th{background:#222}th,td{border-color:#333}}
</style></head><body>
<h1>Pilot — last 7 days</h1>
<p>Generated ${esc(report.generatedAt)} · ${report.users.length} users · estimated Claude cost ${usd(totalCost)} (Sonnet 5.5 at $2 / $10 per million input / output tokens)</p>
<table><thead><tr><th scope="col">User</th><th>Active days</th><th>Sessions done/started</th><th>Minutes</th><th>Exercises</th><th>Reviews</th>
<th>Pieces lost /100 decisions</th><th>Explanations</th><th>Rejected</th><th>Feedback +/−</th><th>Cost</th><th>LLM today</th><th>Errors Claude / import</th><th>Problems reported</th><th>Last games sync</th><th>Last activity</th></tr></thead>
<tbody>${rows || '<tr><td colspan="16">No users yet.</td></tr>'}</tbody></table>
${renderProblemReports(report.problemReports ?? [])}
${renderUserList(report.authorizedUsers ?? [])}
<p><small>New games are fetched automatically every ${report.autoSyncHours ? `${report.autoSyncHours} h` : "— (off)"}. "Last activity" ignores those automatic syncs.
Errors: Claude API errors on explanations / failed game imports, last 7 days.</small></p>
<p><small>Pieces lost per 100 decisions comes from the latest week with analysed games (shared/daily/metrics.js). JSON: /api/admin/pilot</small></p>
</body></html>`;
}

/** What testers sent with "Report a problem", last 14 days. */
function renderProblemReports(reports) {
  const rows = reports.map((r) => `<tr><td><small>${esc(r.at)}</small></td><td>${esc(r.displayName)}<br><small>${esc(r.userId)}</small></td>
    <td><small>${esc(r.page ?? "—")}</small></td><td class="text">${esc(r.text)}</td></tr>`).join("\n");
  return `<h2 id="problems">Problem reports (last 14 days)</h2>
<table class="reports"><thead><tr><th>When</th><th>User</th><th>Page</th><th>Text</th></tr></thead>
<tbody>${rows || '<tr><td colspan="4">No reports.</td></tr>'}</tbody></table>`;
}

/** Authorized users: the invitation list, managed with plain HTML forms (POST, same origin only). */
function renderUserList(users) {
  const action = (u, what, label) => `<form class="inline" method="post" action="/admin/pilot/users/${encodeURIComponent(u.id)}/${what}"><button>${label}</button></form>`;
  const rows = users.map((u) => `<tr${u.disabled ? ' class="off"' : ""}>
    <td>${esc(u.displayName)}<br><small>${esc(u.id)}</small></td><td>${esc(u.note ?? "")}</td>
    <td>${u.disabled ? "Blocked" : "Allowed"}</td><td><small>${esc(u.createdAt ?? "")}</small></td>
    <td>${u.disabled ? action(u, "enable", "Allow") : action(u, "disable", "Block")} ${action(u, "link", "New link")}
    <form class="inline del" method="post" action="/admin/pilot/users/${encodeURIComponent(u.id)}/delete"><input name="confirm" size="10" placeholder="type ${esc(u.id)}" aria-label="Type ${esc(u.id)} to delete"><button>Delete data</button></form></td></tr>`).join("\n");
  return `<h2 id="users">Authorized users</h2>
<p>Only people on this list can enter, through their personal invitation link. Blocking someone ends their access at once.
A new link replaces the old one (use it if a link was shared by mistake).
"Delete data" removes the person and all their data from the server at once (type their id to confirm); backups age out on their own (14 days on the server, REMOTE_KEEP_DAYS on the Storage Box).</p>
<form class="add" method="post" action="/admin/pilot/users">
<input name="name" required maxlength="80" placeholder="Name"><input name="note" maxlength="160" placeholder="Email or chess username (optional)">
<button>Add and create link</button></form>
<table class="users"><thead><tr><th>Name</th><th>Note</th><th>Access</th><th>Added</th><th></th></tr></thead>
<tbody>${rows || '<tr><td colspan="5">No users yet.</td></tr>'}</tbody></table>`;
}

/** Shown once after creating a user or a new link: the token is not stored, so it cannot be shown again. */
export function renderInvitationLink({ user, link, rotated }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>Invitation link</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:24px;max-width:720px;color:#1d1d1f;background:#fafafa}
form.del input{font:inherit;padding:2px 6px;margin-left:8px}.link{font:13px ui-monospace,monospace;word-break:break-all;padding:12px;background:#fff;border:1px solid #ccc;user-select:all}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.link{background:#1a1a1a;border-color:#333}}</style></head><body>
<h1>${rotated ? "New invitation link" : "User added"}: ${esc(user.displayName)}</h1>
<p>Send this link to ${esc(user.displayName)}. Copy it now: it is shown only once.${rotated ? " The previous link no longer works." : ""}</p>
<p class="link">${esc(link)}</p>
<p><a href="/admin/pilot#users">Back to the user list</a></p>
</body></html>`;
}
