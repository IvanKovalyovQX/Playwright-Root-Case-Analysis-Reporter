import type { ReportPayload } from "./types";

function jsonForScript(data: ReportPayload): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function renderReport(data: ReportPayload): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(data.title)}</title>
  <style>${css()}</style>
</head>
<body>
  <a class="skip-link" href="#clusters">Skip to root causes</a>
  <header class="topbar">
    <div class="brand">
      <span class="mark" aria-hidden="true"></span>
      <div>
        <p class="eyebrow">Playwright reporter</p>
        <h1>${escapeHtml(data.title)}</h1>
      </div>
    </div>
    <div class="top-actions">
      <p class="meta" id="run-meta"></p>
      <button type="button" class="ghost" id="theme-toggle" aria-label="Switch color theme">Theme</button>
    </div>
  </header>

  <main>
    <section class="kpis" aria-label="Run summary" id="summary">${staticKpis(data)}</section>

    <div class="toolbar">
      <label class="search">
        <span class="sr-only">Search tests and errors</span>
        <input id="search" type="search" placeholder="Search tests, files, errors" autocomplete="off" />
      </label>
      <div class="chips" role="group" aria-label="Status filter" id="filters"></div>
    </div>

    <section id="clusters" class="layout">
      <div>
        <div class="section-head">
          <h2>Root causes</h2>
          <p>Each card is a cause, not a timeout. Symptom, layer, and what not to do are listed so you do not chase the wrong fix.</p>
        </div>
        <div id="cluster-list" class="stack">${staticClusters(data)}</div>
      </div>
      <aside>
        <div class="section-head">
          <h2>Tests</h2>
          <p id="test-count"></p>
        </div>
        <div id="test-list" class="stack">${staticTests(data)}</div>
      </aside>
    </section>
  </main>

  <dialog id="drawer" aria-labelledby="drawer-title">
    <form method="dialog" class="drawer-head">
      <div>
        <p class="eyebrow" id="drawer-status"></p>
        <h2 id="drawer-title"></h2>
      </div>
      <button value="close" class="ghost" aria-label="Close details">Close</button>
    </form>
    <div id="drawer-body"></div>
  </dialog>

  <script type="application/json" id="report-data">${jsonForScript(data)}</script>
  <script>${clientScript()}</script>
</body>
</html>`;
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

function staticKpis(data: ReportPayload): string {
  const items: Array<[string, number, string]> = [
    ["Tests", data.totals.tests, ""],
    ["Passed", data.totals.passed, "pass"],
    ["Failed", data.totals.failed, "fail"],
    ["Flaky", data.totals.flaky, "warn"],
    ["Skipped", data.totals.skipped, ""],
    ["Timed out", data.totals.timedOut, "fail"],
  ];
  return items
    .map(([label, value, cls]) => `<div class="kpi ${cls}"><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`)
    .join("");
}

function staticClusters(data: ReportPayload): string {
  const failed = data.tests.filter((test) => test.status === "failed" || test.status === "timedOut");
  const visible = new Set(failed.map((test) => test.id));
  const clusters = data.clusters.filter((cluster) => cluster.testIds.some((id) => visible.has(id)));
  if (!clusters.length) {
    return `<div class="empty">No matching root causes. Passing runs show an empty cluster list on purpose.</div>`;
  }
  return clusters
    .map((cluster) => {
      const pct = Math.round(cluster.impact * 100);
      return `<article class="card">
        <div class="row"><h3>${escapeHtml(cluster.title)}</h3><span class="badge fail">${cluster.count}</span></div>
        <p class="muted">${escapeHtml(cluster.summary)}</p>
        <div class="badges">
          <span class="badge info">${escapeHtml(cluster.layer)}</span>
          <span class="badge">${escapeHtml(cluster.category)}</span>
          <span class="badge">${cluster.confidence}% match</span>
          <span class="badge">${pct}% of failures</span>
        </div>
        <p class="muted" style="margin-top:8px">Symptom: ${escapeHtml(cluster.symptom)}</p>
        <div class="meter" aria-hidden="true"><span style="width:${pct}%"></span></div>
        <ol class="steps">${cluster.nextSteps.slice(0, 3).map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
        ${cluster.avoid.length ? `<ul class="avoid">${cluster.avoid.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ul>` : ""}
      </article>`;
    })
    .join("");
}

function staticTests(data: ReportPayload): string {
  const tests = data.tests.filter((test) => test.status === "failed" || test.status === "timedOut");
  if (!tests.length) return `<div class="empty">No failing tests.</div>`;
  return tests
    .map((test) => {
      const status = test.flaky ? "flaky" : test.status;
      const badge = status === "passed" ? "pass" : status === "skipped" ? "warn" : "fail";
      return `<article class="card">
        <div class="row"><strong>${escapeHtml(test.title)}</strong><span class="badge ${badge}">${escapeHtml(status)}</span></div>
        <p class="muted">${escapeHtml(test.file)} · ${escapeHtml(test.project)} · ${fmtMs(test.durationMs)}</p>
        ${test.rootCause ? `<p class="muted">${escapeHtml(test.rootCause.title)}</p>` : ""}
        ${staticThumb(test)}
      </article>`;
    })
    .join("");
}

function testAttachments(test: ReportPayload["tests"][number]) {
  return test.attempts.flatMap((attempt) => attempt.attachments ?? []);
}

function staticThumb(test: ReportPayload["tests"][number]): string {
  if (test.rootCause?.category === "api") return "";
  const shot = testAttachments(test).find((item) => item.kind === "screenshot");
  if (!shot) return "";
  return `<img class="thumb" src="${escapeHtml(shot.src)}" alt="${escapeHtml(shot.name)}" />`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function css(): string {
  return `
:root {
  color-scheme: dark;
  --bg: #0b0f14;
  --bg-accent: radial-gradient(1200px 500px at 10% -10%, #1b2a4a 0%, transparent 55%),
    radial-gradient(900px 400px at 100% 0%, #3a1d2c 0%, transparent 50%);
  --surface: #121821;
  --surface-2: #18202b;
  --line: #2a3545;
  --text: #ecf1f8;
  --muted: #9aa8bb;
  --pass: #3ecf8e;
  --fail: #ff6f7d;
  --warn: #f0b429;
  --info: #7aa2ff;
  --accent: #9b8cff;
  --shadow: 0 16px 40px rgba(0,0,0,.28);
  --radius: 18px;
  --font: "Segoe UI", "Helvetica Neue", system-ui, sans-serif;
  --mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
}
[data-theme="light"] {
  color-scheme: light;
  --bg: #f4f6fb;
  --bg-accent: radial-gradient(1000px 420px at 0% 0%, #dbe7ff 0%, transparent 50%),
    radial-gradient(800px 360px at 100% 0%, #ffd9e0 0%, transparent 46%);
  --surface: #ffffff;
  --surface-2: #f7f9fd;
  --line: #d7deea;
  --text: #152033;
  --muted: #5b6b80;
  --shadow: 0 12px 30px rgba(21,32,51,.08);
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body {
  font-family: var(--font);
  background: var(--bg-accent), var(--bg);
  color: var(--text);
  line-height: 1.45;
}
.skip-link {
  position: absolute; left: -999px; top: 8px;
}
.skip-link:focus { left: 12px; background: var(--surface); padding: 8px 12px; z-index: 8; }
.topbar, main { width: min(1180px, calc(100% - 32px)); margin: 0 auto; }
.topbar {
  display: flex; justify-content: space-between; gap: 16px; align-items: center;
  padding: 28px 0 12px;
}
.brand { display: flex; gap: 14px; align-items: center; }
.mark {
  width: 42px; height: 42px; border-radius: 14px;
  background: conic-gradient(from 210deg, var(--fail), var(--accent), var(--info), var(--fail));
  box-shadow: var(--shadow);
}
.eyebrow { margin: 0; color: var(--muted); font-size: 12px; letter-spacing: .08em; text-transform: uppercase; }
h1, h2, h3, p { margin: 0; }
h1 { font-size: 28px; letter-spacing: -.03em; }
h2 { font-size: 18px; }
.top-actions { display: flex; gap: 12px; align-items: center; }
.meta { color: var(--muted); font-size: 13px; text-align: right; }
.ghost, .chip, button.copy {
  border: 1px solid var(--line); background: var(--surface); color: var(--text);
  border-radius: 999px; padding: 8px 12px; cursor: pointer; font: inherit;
}
.ghost:hover, .chip:hover, .card:hover { border-color: var(--accent); }
.kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; margin: 22px 0; }
.kpi {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 16px; min-height: 92px;
}
.kpi span { display: block; color: var(--muted); font-size: 12px; }
.kpi strong { font-size: 28px; letter-spacing: -.04em; }
.kpi.fail strong { color: var(--fail); }
.kpi.pass strong { color: var(--pass); }
.kpi.warn strong { color: var(--warn); }
.toolbar { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
.search { flex: 1; min-width: 220px; }
.search input {
  width: 100%; border-radius: 14px; border: 1px solid var(--line); background: var(--surface);
  color: var(--text); padding: 12px 14px; font: inherit;
}
.search input:focus, .ghost:focus-visible, .chip:focus-visible, .card:focus-visible, button.copy:focus-visible {
  outline: 2px solid var(--info); outline-offset: 2px;
}
.chips { display: flex; gap: 8px; flex-wrap: wrap; }
.chip[aria-pressed="true"] { background: var(--accent); color: #140f24; border-color: transparent; }
.layout { display: grid; grid-template-columns: 1.4fr .9fr; gap: 18px; padding-bottom: 64px; }
.section-head { margin-bottom: 12px; }
.section-head p, #test-count { color: var(--muted); font-size: 13px; margin-top: 4px; }
.stack { display: grid; gap: 10px; }
.card {
  display: block; width: 100%; text-align: left; background: var(--surface);
  border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 16px 14px;
  color: inherit; box-shadow: none; cursor: pointer; font: inherit;
}
.card h3 { font-size: 16px; margin-bottom: 6px; }
.muted { color: var(--muted); font-size: 13px; }
.row { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.badges { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
.badge {
  font-size: 11px; letter-spacing: .04em; text-transform: uppercase;
  padding: 3px 8px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--line);
}
.badge.fail { color: var(--fail); }
.badge.pass { color: var(--pass); }
.badge.warn { color: var(--warn); }
.badge.info { color: var(--info); }
.meter { height: 6px; background: var(--surface-2); border-radius: 99px; overflow: hidden; margin-top: 10px; }
.meter > span { display: block; height: 100%; background: var(--fail); }
.thumb, .shots img {
  width: 100%; max-height: 280px; object-fit: cover; object-position: top;
  border-radius: 12px; border: 1px solid var(--line); margin-top: 10px;
}
.shots { display: grid; gap: 10px; margin: 12px 0; }
.shots a { display: block; }
.artifacts video { width: 100%; border-radius: 12px; margin: 8px 0; border: 1px solid var(--line); }
.artifacts code { font-size: 12px; word-break: break-all; }
.steps { margin: 8px 0 0; padding-left: 18px; color: var(--muted); font-size: 13px; }
.avoid { margin: 8px 0 0; padding-left: 18px; color: var(--fail); font-size: 13px; }
.callout {
  margin: 10px 0; padding: 10px 12px; border-radius: 12px; background: var(--surface-2);
  border: 1px solid var(--line); font-size: 13px;
}
.callout strong { display: block; margin-bottom: 4px; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.empty {
  border: 1px dashed var(--line); border-radius: var(--radius); padding: 28px; color: var(--muted);
  background: color-mix(in srgb, var(--surface) 80%, transparent);
}
dialog {
  width: min(760px, calc(100% - 24px)); border: 1px solid var(--line); border-radius: 24px;
  background: var(--surface); color: var(--text); padding: 0;
  box-shadow: var(--shadow);
}
dialog::backdrop { background: rgba(6, 8, 12, .55); }
.drawer-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 18px 8px; }
#drawer-body { padding: 0 18px 20px; }
.evidence { display: grid; gap: 8px; margin: 12px 0; }
.evidence div {
  display: grid; grid-template-columns: 110px 1fr; gap: 8px; background: var(--surface-2);
  border-radius: 12px; padding: 10px 12px; font-size: 13px;
}
.evidence dt { color: var(--muted); }
pre, code { font-family: var(--mono); }
pre {
  overflow: auto; background: #0a0e14; color: #d7e3f4; border-radius: 14px; padding: 12px;
  font-size: 12px; line-height: 1.5;
}
[data-theme="light"] pre { background: #111827; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0,0,0,0); border: 0;
}
@media (max-width: 900px) {
  .kpis { grid-template-columns: repeat(2, 1fr); }
  .layout { grid-template-columns: 1fr; }
  .topbar { flex-direction: column; align-items: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
`;
}

function clientScript(): string {
  return `
try {
const data = JSON.parse(document.getElementById("report-data").textContent);
const clusterList = document.getElementById("cluster-list");
const testList = document.getElementById("test-list");
const searchInput = document.getElementById("search");
const filtersEl = document.getElementById("filters");
const drawer = document.getElementById("drawer");
const themeToggle = document.getElementById("theme-toggle");
let statusFilter = "failed";
let query = "";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.setAttribute("aria-pressed", String(theme === "light"));
  themeToggle.textContent = theme === "light" ? "Dark" : "Light";
  localStorage.setItem("rca-theme", theme);
}
applyTheme(localStorage.getItem("rca-theme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
themeToggle.addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"));

function fmtMs(ms) {
  if (ms < 1000) return ms + "ms";
  if (ms < 60000) return (ms / 1000).toFixed(1) + "s";
  return Math.floor(ms / 60000) + "m " + Math.round((ms % 60000) / 1000) + "s";
}
function badgeClass(status) {
  if (status === "passed") return "pass";
  if (status === "skipped") return "warn";
  if (status === "timedOut" || status === "failed" || status === "interrupted") return "fail";
  return "info";
}
function escape(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

document.getElementById("run-meta").textContent =
  new Date(data.generatedAt).toLocaleString() + " · " + fmtMs(data.durationMs) +
  (data.baseURL ? " · " + data.baseURL : "");

const kpis = [
  ["Tests", data.totals.tests, ""],
  ["Passed", data.totals.passed, "pass"],
  ["Failed", data.totals.failed, "fail"],
  ["Flaky", data.totals.flaky, "warn"],
  ["Skipped", data.totals.skipped, ""],
  ["Timed out", data.totals.timedOut, "fail"]
];
document.getElementById("summary").innerHTML = kpis.map(([label, value, cls]) =>
  '<div class="kpi ' + cls + '"><span>' + label + '</span><strong>' + value + '</strong></div>'
).join("");

const filterOpts = ["failed", "passed", "flaky", "skipped", "all"];
filtersEl.innerHTML = filterOpts.map((opt) =>
  '<button class="chip" type="button" data-filter="' + opt + '" aria-pressed="' + String(opt === statusFilter) + '">' + opt + '</button>'
).join("");
filtersEl.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-filter]");
  if (!btn) return;
  statusFilter = btn.dataset.filter;
  for (const chip of filtersEl.querySelectorAll(".chip")) chip.setAttribute("aria-pressed", String(chip === btn));
  render();
});
searchInput.addEventListener("input", () => { query = searchInput.value.trim().toLowerCase(); render(); });
window.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== searchInput) {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape" && drawer.open) drawer.close();
});

function matchesFilter(test) {
  if (statusFilter === "all") return true;
  if (statusFilter === "flaky") return test.flaky;
  if (statusFilter === "failed") return test.status === "failed" || test.status === "timedOut";
  return test.status === statusFilter;
}
function matchesQuery(test) {
  if (!query) return true;
  const blob = [test.title, test.file, test.project, test.rootCause?.title, test.rootCause?.summary, test.attempts.at(-1)?.errorMessage]
    .join(" ").toLowerCase();
  return blob.includes(query);
}

function render() {
  const tests = data.tests.filter((test) => matchesFilter(test) && matchesQuery(test));
  document.getElementById("test-count").textContent = tests.length + " shown";
  const visibleIds = new Set(tests.map((test) => test.id));
  const clusters = data.clusters.filter((cluster) => cluster.testIds.some((id) => visibleIds.has(id)));

  clusterList.innerHTML = clusters.length ? clusters.map((cluster) => {
    const pct = Math.round(cluster.impact * 100);
    return '<button class="card" type="button" data-cluster="' + escape(cluster.id) + '">' +
      '<div class="row"><h3>' + escape(cluster.title) + '</h3><span class="badge fail">' + cluster.count + '</span></div>' +
      '<p class="muted">' + escape(cluster.summary) + '</p>' +
      '<div class="badges"><span class="badge info">' + escape(cluster.layer) + '</span>' +
      '<span class="badge">' + escape(cluster.category) + '</span>' +
      '<span class="badge">' + cluster.confidence + '% match</span>' +
      '<span class="badge">' + pct + '% of failures</span></div>' +
      (cluster.symptom ? '<p class="muted" style="margin-top:8px">Symptom: ' + escape(cluster.symptom) + '</p>' : '') +
      '<div class="meter" aria-hidden="true"><span style="width:' + pct + '%"></span></div>' +
      '<ol class="steps">' + cluster.nextSteps.slice(0, 2).map((step) => '<li>' + escape(step) + '</li>').join("") + '</ol>' +
      '</button>';
  }).join("") : '<div class="empty">No matching root causes. Passing runs show an empty cluster list on purpose.</div>';

  testList.innerHTML = tests.length ? tests.map((test) => {
    const status = test.flaky ? "flaky" : test.status;
    return '<button class="card" type="button" data-test="' + escape(test.id) + '">' +
      '<div class="row"><strong>' + escape(test.title) + '</strong><span class="badge ' + badgeClass(test.status) + '">' + status + '</span></div>' +
      '<p class="muted">' + escape(test.file) + ' · ' + escape(test.project) + ' · ' + fmtMs(test.durationMs) + '</p>' +
      (test.rootCause ? '<p class="muted">' + escape(test.rootCause.title) + '</p>' : '') +
      renderThumb(test) +
      '</button>';
  }).join("") : '<div class="empty">No tests match this filter.</div>';
}

clusterList.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-cluster]");
  if (!btn) return;
  const cluster = data.clusters.find((item) => item.id === btn.dataset.cluster);
  if (cluster) openCluster(cluster);
});
testList.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-test]");
  if (!btn) return;
  const test = data.tests.find((item) => item.id === btn.dataset.test);
  if (test) openTest(test);
});

function openCluster(cluster) {
  document.getElementById("drawer-status").textContent = cluster.layer + " · " + cluster.category + " · " + cluster.confidence + "% match";
  document.getElementById("drawer-title").textContent = cluster.title;
  const tests = cluster.testIds.map((id) => data.tests.find((test) => test.id === id)).filter(Boolean);
  document.getElementById("drawer-body").innerHTML =
    renderAnalysis(cluster) +
    renderEvidence(cluster.evidence) +
    '<h3>Do</h3><ol class="steps">' + cluster.nextSteps.map((step) => '<li>' + escape(step) + '</li>').join("") + '</ol>' +
    (cluster.avoid?.length ? '<h3>Do not</h3><ul class="avoid">' + cluster.avoid.map((step) => '<li>' + escape(step) + '</li>').join("") + '</ul>' : '') +
    '<h3>Affected tests</h3><div class="stack" style="margin-top:10px">' +
    tests.map((test) => '<button class="card" type="button" data-open-test="' + escape(test.id) + '"><strong>' + escape(test.title) + '</strong><p class="muted">' + escape(test.file) + '</p></button>').join("") +
    '</div>';
  drawer.showModal();
}
function openTest(test) {
  const attempt = test.attempts.at(-1) || {};
  document.getElementById("drawer-status").textContent = (test.flaky ? "flaky · " : "") + test.status;
  document.getElementById("drawer-title").textContent = test.title;
  document.getElementById("drawer-body").innerHTML =
    '<p class="muted">' + escape(test.file) + (test.line ? ':' + test.line : '') + ' · ' + escape(test.project) + ' · ' + fmtMs(test.durationMs) + '</p>' +
    (test.rootCause ? '<h3 style="margin-top:14px">' + escape(test.rootCause.title) + '</h3>' + renderAnalysis(test.rootCause) + renderEvidence(test.rootCause.evidence) +
      '<h3>Do</h3><ol class="steps">' + test.rootCause.nextSteps.map((step) => '<li>' + escape(step) + '</li>').join("") + '</ol>' +
      (test.rootCause.avoid?.length ? '<h3>Do not</h3><ul class="avoid">' + test.rootCause.avoid.map((step) => '<li>' + escape(step) + '</li>').join("") + '</ul>' : '') : '') +
    renderArtifacts(test) +
    (attempt.errorMessage ? '<div class="row" style="margin:14px 0 8px"><h3>Error</h3><button class="copy" type="button" data-copy="' + encodeURIComponent(attempt.errorMessage) + '">Copy</button></div><pre>' + escape(attempt.errorMessage) + (attempt.errorStack ? '\\n' + escape(attempt.errorStack) : '') + '</pre>' : '') +
    renderAttempts(test);
  drawer.showModal();
}
function renderAnalysis(item) {
  return '<div class="callout"><strong>Symptom</strong>' + escape(item.symptom || "See error below.") + '</div>' +
    '<div class="callout"><strong>Root cause</strong>' + escape(item.summary) + '</div>' +
    '<div class="badges"><span class="badge info">' + escape(item.layer || "") + '</span><span class="badge">' + escape(item.category || "") + '</span></div>';
}
function attachmentsOf(test) {
  return (test.attempts || []).flatMap((attempt) => attempt.attachments || []);
}
function renderThumb(test) {
  if (test.rootCause && test.rootCause.category === "api") return "";
  const shot = attachmentsOf(test).find((item) => item.kind === "screenshot");
  return shot ? '<img class="thumb" src="' + escape(shot.src) + '" alt="' + escape(shot.name) + '" />' : "";
}
function renderArtifacts(test) {
  const attachments = attachmentsOf(test).filter((item) => !(test.rootCause && test.rootCause.category === "api" && item.kind === "screenshot"));
  if (!attachments.length) return "";
  const shots = attachments.filter((item) => item.kind === "screenshot");
  const videos = attachments.filter((item) => item.kind === "video");
  const traces = attachments.filter((item) => item.kind === "trace");
  const others = attachments.filter((item) => item.kind === "other");
  let html = '<div class="artifacts"><h3 style="margin-top:16px">Screenshots and traces</h3>';
  if (shots.length) {
    html += '<div class="shots">' + shots.map((shot) =>
      '<a href="' + escape(shot.src) + '" target="_blank" rel="noreferrer"><img src="' + escape(shot.src) + '" alt="' + escape(shot.name) + '" /></a>'
    ).join("") + '</div>';
  }
  html += videos.map((video) => '<video controls src="' + escape(video.src) + '"></video>').join("");
  html += traces.map((trace) =>
    '<p class="muted">Trace: <a href="' + escape(trace.src) + '" download>' + escape(trace.name) + '.zip</a></p>' +
    '<p class="muted">Open locally: <code>npx playwright show-trace rca-report/' + escape(trace.src) + '</code></p>'
  ).join("");
  html += others.map((item) =>
    '<p class="muted"><a href="' + escape(item.src) + '" target="_blank" rel="noreferrer">' + escape(item.name) + '</a></p>'
  ).join("");
  return html + '</div>';
}
function renderEvidence(evidence) {
  if (!evidence?.length) return "";
  return '<dl class="evidence">' + evidence.map((item) => '<div><dt>' + escape(item.label) + '</dt><dd>' + escape(item.value) + '</dd></div>').join("") + '</dl>';
}
function renderAttempts(test) {
  return '<h3 style="margin-top:16px">Attempts</h3>' + test.attempts.map((attempt) =>
    '<p class="muted">#' + (attempt.retry + 1) + ' · ' + attempt.status + ' · ' + fmtMs(attempt.durationMs) + '</p>' +
    (attempt.steps?.length ? '<ol class="steps">' + attempt.steps.slice(-8).map((step) => '<li>' + escape(step.title) + (step.error ? ' — failed' : '') + '</li>').join("") + '</ol>' : '')
  ).join("");
}
document.getElementById("drawer-body").addEventListener("click", (event) => {
  const openTestBtn = event.target.closest("[data-open-test]");
  if (openTestBtn) {
    const test = data.tests.find((item) => item.id === openTestBtn.dataset.openTest);
    if (test) openTest(test);
    return;
  }
  const copyBtn = event.target.closest("[data-copy]");
  if (copyBtn) navigator.clipboard.writeText(decodeURIComponent(copyBtn.dataset.copy));
});
render();
} catch (error) {
  console.error("RCA report UI failed; static content is still visible.", error);
}
`;
}
