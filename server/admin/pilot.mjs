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
tr.off{opacity:.5}form.inline{display:inline;margin:0}button{font:inherit;padding:3px 10px;cursor:pointer}
.add{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.add input{font:inherit;padding:4px 8px}.users td,.users th{text-align:left}
.link{font:13px ui-monospace,monospace;word-break:break-all;padding:12px;background:#fff;border:1px solid #ccc;user-select:all}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}table{background:#1a1a1a}thead th{background:#222}th,td{border-color:#333}}
</style></head><body>
<h1>Pilot — last 7 days</h1>
<p>Generated ${esc(report.generatedAt)} · ${report.users.length} users · estimated Claude cost ${usd(totalCost)} (Sonnet 5.5 at $2 / $10 per million input / output tokens)</p>
<table><thead><tr><th scope="col">User</th><th>Active days</th><th>Sessions done/started</th><th>Minutes</th><th>Exercises</th><th>Reviews</th>
<th>Pieces lost /100 decisions</th><th>Explanations</th><th>Rejected</th><th>Feedback +/−</th><th>Cost</th><th>LLM today</th><th>Last event</th></tr></thead>
<tbody>${rows || '<tr><td colspan="13">No users yet.</td></tr>'}</tbody></table>
${renderUserList(report.authorizedUsers ?? [])}
<p><small>Pieces lost per 100 decisions comes from the latest week with analysed games (shared/daily/metrics.js). JSON: /api/admin/pilot</small></p>
</body></html>`;
}

/** Authorized users: the invitation list, managed with plain HTML forms (POST, same origin only). */
function renderUserList(users) {
  const action = (u, what, label) => `<form class="inline" method="post" action="/admin/pilot/users/${encodeURIComponent(u.id)}/${what}"><button>${label}</button></form>`;
  const rows = users.map((u) => `<tr${u.disabled ? ' class="off"' : ""}>
    <td>${esc(u.displayName)}<br><small>${esc(u.id)}</small></td><td>${esc(u.note ?? "")}</td>
    <td>${u.disabled ? "Blocked" : "Allowed"}</td><td><small>${esc(u.createdAt ?? "")}</small></td>
    <td>${u.disabled ? action(u, "enable", "Allow") : action(u, "disable", "Block")} ${action(u, "link", "New link")}</td></tr>`).join("\n");
  return `<h2 id="users">Authorized users</h2>
<p>Only people on this list can enter, through their personal invitation link. Blocking someone ends their access at once.
A new link replaces the old one (use it if a link was shared by mistake).</p>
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
.link{font:13px ui-monospace,monospace;word-break:break-all;padding:12px;background:#fff;border:1px solid #ccc;user-select:all}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.link{background:#1a1a1a;border-color:#333}}</style></head><body>
<h1>${rotated ? "New invitation link" : "User added"}: ${esc(user.displayName)}</h1>
<p>Send this link to ${esc(user.displayName)}. Copy it now: it is shown only once.${rotated ? " The previous link no longer works." : ""}</p>
<p class="link">${esc(link)}</p>
<p><a href="/admin/pilot#users">Back to the user list</a></p>
</body></html>`;
}
