/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const source = fs.readFileSync("src/components/global/TeamPerformanceView.tsx", "utf8");
const notificationsSource = fs.readFileSync("src/components/global/GlobalNotificationsView.tsx", "utf8");

test("Team Performance tabs precede the collapsible filters and readiness notices", () => {
  const heading = source.indexOf("<h1 className=\"mt-1 text-2xl font-bold text-slate-950\">Team Performance</h1>");
  const tabs = source.indexOf("<nav aria-label=\"Team Performance sections\"");
  const filters = source.indexOf("<details className=\"group rounded-xl border border-slate-200 bg-white shadow-sm\">");
  const workTab = source.indexOf("{tab === \"Work Records\" && (");
  const readiness = source.indexOf("<ReadinessNotices readiness={data.readiness} />");
  assert.ok(heading >= 0);
  assert.ok(heading < tabs);
  assert.ok(tabs < filters);
  assert.ok(filters < workTab);
  assert.ok(workTab < readiness);
});

test("Global Notifications uses a dark header and an accessible Global breadcrumb", () => {
  const header = notificationsSource.slice(
    notificationsSource.indexOf("<header"),
    notificationsSource.indexOf("</header>"),
  );
  assert.match(header, /bg-slate-950/);
  assert.match(header, /aria-label="Breadcrumb"/);
  assert.match(header, /<li>Global<\/li>/);
  assert.match(header, /aria-current="page"[^>]*>Notifications<\/li>/);
  assert.equal((notificationsSource.match(/<h1\b/g) ?? []).length, 1);
  assert.ok(notificationsSource.indexOf("</header>") <
    notificationsSource.indexOf('<nav aria-label="Notification sections"'));
});
