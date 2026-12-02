import { renderMarkdown } from "../markdown";
import { runStats, type RunStats } from "../stats";
import type { ClusterSnapshot, GroupedIssue, IssueTag, RawDiagnostic, ReportPayload, RunHistoryEntry, Severity, TestSnapshot } from "../types";
import { clientScript } from "./client-script";
import { escapeHtml as esc, fmtMs, itemStatus, jsonForScript, location, runName, statusPill, tagClass, tagPill } from "./format";
import { renderPanel, stabilityRuns } from "./inspector";
import { css, dashboardCss } from "./styles";

export { css, esc as escapeHtml, fmtMs };

/**
 * Standalone report page in the Playwright Studio look: run card, KPI row, trend and hotspots, filter toolbar
 * and a master-detail split (cards left, diagnostic inspector right). Everything is rendered and escaped here,
 * so the page reads without JavaScript; the client script only filters, switches panels and tabs, and copies.
 */

export type RenderOptions = {
  /** Previous runs, oldest first, including this one (history.json): enables the trend chart, deltas and stability. */
  history?: RunHistoryEntry[];
};

const MAIN_TAGS: IssueTag[] = ["ASSERTION", "API", "LOCATOR", "SENSITIVE"];
const EXTRA_TAGS: IssueTag[] = ["TIMEOUT", "NETWORK", "OTHER"];
const STATUS_FILTERS = ["all", "failed", "passed", "flaky", "healed", "skipped"] as const;
const SEVERITY_ORDER: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const MAX_HOTSPOTS = 4;
const TREND_RUNS = 10;
const FAIL_HINT = "Diagnostic only. Classify the failure and add business context.";

type Item = { key: string; test: TestSnapshot; issue?: GroupedIssue };

export function renderReport(data: ReportPayload, options: RenderOptions = {}): string {
  const stats = runStats(data);
  const history = options.history ?? [];
  const clusterOf = new Map<string, ClusterSnapshot>();
  for (const cluster of stats.clusters) for (const id of cluster.testIds) clusterOf.set(id, cluster);
  const testsById = new Map(data.tests.map((test) => [test.id, test]));

  const items: Item[] = [];
  const withIssue = new Set<string>();
  for (const issue of stats.issues) {
    const test = testsById.get(issue.testId);
    if (!test) continue;
    withIssue.add(test.id);
    items.push({ key: `issue:${issue.groupId}`, test, issue });
  }
  for (const test of data.tests) if (!withIssue.has(test.id)) items.push({ key: `test:${test.id}`, test });

  const hasFailures = stats.failing.length > 0;
  const defaultFilter = hasFailures ? "failed" : "all";
  const firstKey = (hasFailures ? items.find((item) => itemStatus(item.test) === "failed") : items[0])?.key;
  const tags = [...MAIN_TAGS, ...EXTRA_TAGS.filter((tag) => tagCount(stats.issues, tag) > 0)];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(data.title)}</title>
  <style>${css()}${dashboardCss()}</style>
</head>
<body class="rca">
  <a class="skip-link" href="#triage">Skip to failures</a>
  <header class="topbar brandbar">
    <div class="brand">
      <span class="mark" aria-hidden="true"></span>
      <div>
        <p class="eyebrow">Playwright RCA</p>
        <h1>${esc(data.title)}</h1>
      </div>
    </div>
    <button type="button" class="btn" id="theme-toggle" aria-label="Switch color theme">Theme</button>
  </header>

  <main>
    ${runCard(data, stats)}

    <section class="kpi-row" aria-label="Run summary" id="summary">${kpis(data, stats, history)}</section>

    <section class="analytics" aria-label="Analytics">
      ${trend(history)}
      ${hotspots(stats)}
    </section>

    <section class="toolbar rca-toolbar" aria-label="Filters">
      <div class="group" role="group" aria-label="Status filter" id="filters">
        ${STATUS_FILTERS.map((status) => `<button type="button" class="fpill" data-filter="${status}" aria-pressed="${status === defaultFilter}">${status[0].toUpperCase() + status.slice(1)} <span>(${statusCount(data.tests, status)})</span></button>`).join("")}
      </div>
      <span class="divider" aria-hidden="true"></span>
      <div class="group" role="group" aria-label="Tag filter" id="tag-filters">
        ${tags.map((tag) => `<button type="button" class="tpill" data-tag="${tag}" aria-pressed="false">${tagPill(tag)}</button>`).join("")}
      </div>
      <span class="divider" aria-hidden="true"></span>
      <label class="switch"><input type="checkbox" id="group-toggle" checked data-grouped="${stats.issues.length}" data-raw="${stats.rawDiagnostics.length}" /> Group paired diagnostics <b id="group-state">ON (${stats.issues.length})</b></label>
      <label class="searchbox">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
        <span class="sr-only">Search tests, files and hashes</span>
        <input id="search" type="search" placeholder="Search title, file path or hash (e.g. ${esc(stats.rawDiagnostics[0]?.hash ?? "0E3C64E4149F")})  /" autocomplete="off" />
        <button type="button" id="search-clear" aria-label="Clear search">✕</button>
      </label>
    </section>

    <section class="split" id="triage">
      <div class="master">
        <div class="master-head"><h2 class="sr-only">Results</h2><span id="result-count">Showing ${items.length} items (Grouped Root Causes)</span><span class="mono">Click card to inspect</span></div>
        <ul class="item-list" id="item-list">
          ${items.map((item) => itemCard(item, clusterOf.get(item.test.id), history, item.key === firstKey)).join("\n          ")}
          ${stats.rawDiagnostics.map((raw) => rawCard(raw, testsById.get(raw.testId), clusterOf.get(raw.testId))).join("\n          ")}
        </ul>
        <div class="empty" id="no-results" hidden>Nothing matches these filters.</div>
        ${items.length ? "" : `<div class="empty">No tests ran.</div>`}
      </div>
      <aside class="inspector" aria-label="Diagnostic inspector" id="inspector">
        ${items.map((item, index) => renderPanel(item.key, index, item.test, item.issue, { history, cluster: clusterOf.get(item.test.id) }, item.key === firstKey)).join("\n        ")}
        <div class="inspect empty-pane" id="empty-pane"${firstKey ? " hidden" : ""}>Select a test to see its diagnostics.</div>
      </aside>
    </section>
  </main>

  <script type="application/json" id="report-data">${jsonForScript(data)}</script>
  <script type="application/json" id="summary-md">${jsonForScript(renderMarkdown(data))}</script>
  <script>${clientScript()}</script>
</body>
</html>`;
}

function baseName(file: string): string {
  return file.split(/[\\/]/).pop() || file;
}

function formatDate(iso: string): string | undefined {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function runCard(data: ReportPayload, stats: RunStats): string {
  const projects = [...new Set(data.tests.map((test) => test.project).filter(Boolean))].sort();
  const verdict = stats.ok
    ? `<span class="pill lg c-green">PASSED</span>`
    : `<span class="pill lg c-red">FAILED (${stats.rootCauseCount} Root Cause${stats.rootCauseCount === 1 ? "" : "s"})</span>`;
  const sep = `<span class="sep" aria-hidden="true">•</span>`;
  const date = formatDate(data.generatedAt);
  const line2: string[] = [];
  if (data.meta?.branch) line2.push(`<span>Branch: <b>${esc(data.meta.branch)}</b>${data.meta.commit ? ` <span class="mono">(commit ${esc(data.meta.commit.slice(0, 7))})</span>` : ""}</span>`);
  else if (data.meta?.commit) line2.push(`<span>Commit: <b>${esc(data.meta.commit.slice(0, 7))}</b></span>`);
  if (projects.length) line2.push(`<span>Projects: <b>${esc(projects.join(", "))}</b></span>`);
  if (data.workers !== undefined) line2.push(`<span>Workers: <b>${data.workers}</b></span>`);
  const line3 = [`<span>Total Duration: <b>${fmtMs(data.durationMs)}</b></span>`];
  if (data.baseURL) line3.push(`<span>Base URL: <b>${esc(data.baseURL)}</b></span>`);
  return `<section class="runcard" aria-label="Run" id="run-meta">
      <div class="lines">
        <div class="line">${data.meta?.runId ? `<span class="pill lg c-purple">Run #${esc(data.meta.runId)}</span>` : ""}${verdict}${date ? `${sep}<time datetime="${esc(data.generatedAt)}">${esc(date)}</time>` : ""}</div>
        ${line2.length ? `<div class="line">${line2.join(sep)}</div>` : ""}
        <div class="line">${line3.join(sep)}</div>
      </div>
      <div class="actions">
        <button type="button" class="btn" id="export-json"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14"></path></svg>Export JSON</button>
        <button type="button" class="btn" id="export-html"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m8 8-4 4 4 4m8-8 4 4-4 4"></path></svg>Export HTML</button>
        <button type="button" class="btn primary" id="copy-md">Copy Markdown summary${stats.healableCount ? ` (${stats.healableCount} healable)` : ""}</button>
      </div>
    </section>`;
}

function statusCount(tests: TestSnapshot[], status: (typeof STATUS_FILTERS)[number]): number {
  return status === "all" ? tests.length : tests.filter((test) => itemStatus(test) === status).length;
}

function tagCount(issues: GroupedIssue[], tag: IssueTag): number {
  return issues.filter((issue) => issue.tags.includes(tag)).length;
}

function pct(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 100) : 0;
}

function rate(passed: number, tests: number): number {
  return tests ? Math.round((passed / tests) * 1000) / 10 : 0;
}

function kpis(data: ReportPayload, stats: RunStats, history: RunHistoryEntry[]): string {
  const healed = data.tests.filter((test) => itemStatus(test) === "healed").length;
  const segments: Array<[string, string, number]> = [
    ["passed", "Pass", stats.passed],
    ["healed", "Healed", healed],
    ["failed", "Fail", stats.failing.length],
    ["flaky", "Flaky", Math.max(0, stats.flaky - healed)],
    ["skipped", "Skip", stats.skipped],
  ];
  const passRate = rate(stats.passed, stats.tests);
  const previous = history.length > 1 ? history[history.length - 2] : undefined;
  const delta = previous ? Math.round((passRate - rate(previous.passed, previous.tests)) * 10) / 10 : undefined;
  const deltaPill = delta === undefined ? "" : `<span class="pill ${delta < 0 ? "c-red" : "c-green"}" style="text-transform:none">${delta > 0 ? "+" : ""}${delta}% vs ${esc(runName(previous!.runId, previous!.generatedAt))}</span>`;

  const paired = stats.issues.filter((issue) => new Set(issue.diagnostics.map((item) => item.category)).size > 1);
  const pairCounts = new Map<string, number>();
  for (const issue of paired) {
    const combo = [...new Set(issue.diagnostics.map((item) => item.category))].sort().join("+");
    pairCounts.set(combo, (pairCounts.get(combo) ?? 0) + 1);
  }
  const topPair = [...pairCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  const tagButtons = [...MAIN_TAGS, ...EXTRA_TAGS.filter((tag) => tagCount(stats.issues, tag) > 0)]
    .map((tag) => `<button type="button" class="tag-btn" data-tag-toggle="${tag}" aria-pressed="false" aria-label="Filter ${tag}: ${tagCount(stats.issues, tag)}"><span class="pill ${tagClass(tag)}">${tag}<b>${tagCount(stats.issues, tag)}</b></span></button>`)
    .join("");

  const healedTests = data.tests.filter((test) => itemStatus(test) === "healed");
  const candidates = stats.issues.filter((issue) => issue.healable);
  const locked = stats.issues.filter((issue) => !issue.healable);
  const lockedApi = locked.filter((issue) => issue.tags.includes("API")).length;
  const slowest = stats.slowestSpecs[0];
  const suiteDuration = data.tests.reduce((sum, test) => sum + test.durationMs, 0);

  return `
    <article class="kpi-card">
      <div class="head"><h2>Pass Rate</h2>${deltaPill}</div>
      <div class="big">${passRate}%<small>(${stats.passed}/${stats.tests} passed)</small></div>
      <div class="segbar" role="img" aria-label="${segments.map(([, label, value]) => `${label} ${value}`).join(", ")}">${segments
        .filter(([, , value]) => value > 0)
        .map(([cls, label, value]) => `<span class="seg-${cls}" style="flex:${value}" title="${label}: ${value}"></span>`)
        .join("")}</div>
      <ul class="legend">${segments.filter(([cls, , value]) => value > 0 || cls !== "healed").map(([cls, label, value]) => `<li class="${cls}"><span>${value}</span><span>${label}</span></li>`).join("")}</ul>
    </article>
    <article class="kpi-card">
      <div class="head"><h2>Failures &amp; Root Causes</h2>${stats.rootCauseCount ? `<span class="dot-live" aria-hidden="true"></span>` : ""}</div>
      <div class="big${stats.rootCauseCount ? " red" : ""}" id="kpi-root-causes">${stats.rootCauseCount} Root Cause${stats.rootCauseCount === 1 ? "" : "s"}</div>
      <p>from <b>${stats.rawDiagnostics.length}</b> raw diagnostic event${stats.rawDiagnostics.length === 1 ? "" : "s"}</p>
      ${topPair ? `<div class="inner">${paired.length} paired <span class="mono" style="color:var(--info)">${esc(topPair[0])}</span>${pairCounts.size > 1 ? " (and others)" : ""} deduplicated</div>` : ""}
    </article>
    <article class="kpi-card">
      <div class="head"><h2>Failure Classification</h2><span class="corner">${stats.rawDiagnostics.length} DIAGNOSTICS</span></div>
      <div class="tag-counts">${tagButtons}</div>
      <p class="hint">Click tag badge to isolate in list</p>
    </article>
    <article class="kpi-card">
      <div class="head"><h2>Auto-Healer Status</h2><span class="pill c-purple">heuristic</span></div>
      <div class="healer-rows">
        <div><strong style="color:var(--pass)">${healedTests.length} Healed</strong><span title="${esc(healedTests[0]?.file ?? "")}">${esc(healedTests[0] ? baseName(healedTests[0].file) : "—")}</span></div>
        <div><strong style="color:var(--accent)">${candidates.length} Candidate${candidates.length === 1 ? "" : "s"}</strong><span title="${esc(candidates[0] ? location(candidates[0].file, candidates[0].line) : "")}">${esc(candidates[0] ? location(baseName(candidates[0].file), candidates[0].line) : "—")}</span></div>
      </div>
      <p class="hint">${locked.length} failure${locked.length === 1 ? "" : "s"} locked (non-healable)${lockedApi ? `, ${lockedApi} API` : ""}${stats.criticalSecurityCount ? `, ${stats.criticalSecurityCount} critical security` : ""}</p>
    </article>
    <article class="kpi-card">
      <div class="head"><h2>Performance &amp; Slowest</h2><span class="corner">p95: ${fmtMs(stats.p95DurationMs)}</span></div>
      <div class="big">${fmtMs(stats.avgDurationMs)}<small>avg / test</small></div>
      <p>Slowest: ${slowest ? `<span class="mono" style="color:var(--warn)" title="${esc(slowest.file)}">${esc(baseName(slowest.file))}</span> <span class="mono">${fmtMs(slowest.durationMs)}</span>` : "—"}</p>
      <div class="foot"><span>Suite Duration</span><b>${fmtMs(suiteDuration)}</b></div>
    </article>`;
}

function trend(history: RunHistoryEntry[]): string {
  const runs = history.slice(-TREND_RUNS);
  const head = `<div class="panel-head"><div><h2>Run History &amp; Pass Rate Trend (Last ${TREND_RUNS} Runs)</h2><p>Pass rate % (bars) and run duration (strip below) · hover a bar to inspect</p></div></div>`;
  if (runs.length < 2) {
    return `<div class="panel trend" id="trend">${head}<p class="note">The trend appears from the second run: the reporter keeps the last runs in history.json next to the report.</p></div>`;
  }
  const W = 420;
  const H = 150;
  const left = 30;
  const right = 6;
  const top = 8;
  const bottom = 18;
  const rates = runs.map((entry) => rate(entry.passed, entry.tests));
  const floor = Math.max(0, Math.min(80, Math.floor((Math.min(...rates) - 5) / 10) * 10));
  const y = (value: number) => top + (1 - (value - floor) / (100 - floor)) * (H - top - bottom);
  const slot = (W - left - right) / runs.length;
  const barW = Math.min(22, slot * 0.6);
  const ticks = [100, Math.round((100 + floor) / 2), floor];
  const latest = runs[runs.length - 1];
  const readout = (entry: RunHistoryEntry) => ({
    run: runName(entry.runId, entry.generatedAt),
    rate: `${rate(entry.passed, entry.tests)}%`,
    detail: `(${entry.passed}/${entry.tests}) • ${fmtMs(entry.durationMs)}`,
  });
  const now = readout(latest);
  const maxDuration = Math.max(...runs.map((entry) => entry.durationMs), 1);
  const D = 34;
  const dy = (value: number) => 4 + (1 - value / maxDuration) * (D - 8);
  const dx = (i: number) => left + slot * i + slot / 2;
  const durPath = runs.map((entry, i) => `${i ? "L" : "M"}${dx(i).toFixed(1)} ${dy(entry.durationMs).toFixed(1)}`).join(" ");
  const tone = (value: number) => (value >= 95 ? "bar-good" : value >= 85 ? "bar-mid" : "bar-bad");
  return `<div class="panel trend" id="trend">
        ${head}
        <div class="readout" id="trend-readout" aria-live="polite" data-run="${esc(now.run)}" data-rate="${esc(now.rate)}" data-detail="${esc(now.detail)}">Run <b data-r="run">${esc(now.run)}</b>: <span class="rate ${tone(rate(latest.passed, latest.tests)) === "bar-bad" ? "sev-text-CRITICAL" : ""}" data-r="rate">${esc(now.rate)}</span> <span data-r="detail">${esc(now.detail)}</span></div>
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pass rate over the last ${runs.length} runs">
          ${ticks.map((tick) => `<line class="grid-line" x1="${left}" x2="${W - right}" y1="${y(tick).toFixed(1)}" y2="${y(tick).toFixed(1)}" /><text class="axis" x="${left - 4}" y="${(y(tick) + 3).toFixed(1)}" text-anchor="end">${tick}%</text>`).join("")}
          ${runs.map((entry, i) => {
            const value = rates[i];
            const x = left + slot * i + (slot - barW) / 2;
            const r = readout(entry);
            const isNow = i === runs.length - 1;
            return `<g class="run-bar${isNow ? " now" : ""}" tabindex="0" data-run="${esc(r.run)}" data-rate="${esc(r.rate)}" data-detail="${esc(r.detail)}"><title>${esc(`${r.run}: ${r.rate} ${r.detail}`)}</title><rect class="hit" x="${(left + slot * i).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${H - top - bottom}" /><rect class="v ${tone(value)}" x="${x.toFixed(1)}" y="${y(value).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, H - bottom - y(value)).toFixed(1)}" rx="3" /><text class="axis" x="${(left + slot * i + slot / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(r.run)}</text></g>`;
          }).join("")}
        </svg>
        <svg viewBox="0 0 ${W} ${D}" role="img" aria-label="Run duration over the last ${runs.length} runs">
          <text class="caption" x="${left - 4}" y="${D / 2 + 3}" text-anchor="end">time</text>
          <line class="grid-line" x1="${left}" x2="${W - right}" y1="${D - 4}" y2="${D - 4}" />
          <path d="${durPath}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          ${runs.map((entry, i) => `<circle class="dur" cx="${dx(i).toFixed(1)}" cy="${dy(entry.durationMs).toFixed(1)}" r="3"><title>${esc(`${runName(entry.runId, entry.generatedAt)}: ${fmtMs(entry.durationMs)}`)}</title></circle>`).join("")}
        </svg>
        <table class="sr-table"><caption>Run history</caption><thead><tr><th>Run</th><th>Pass rate</th><th>Passed</th><th>Duration</th></tr></thead><tbody>${runs
          .map((entry) => `<tr><td>${esc(runName(entry.runId, entry.generatedAt))}</td><td>${rate(entry.passed, entry.tests)}%</td><td>${entry.passed}/${entry.tests}</td><td>${fmtMs(entry.durationMs)}</td></tr>`)
          .join("")}</tbody></table>
      </div>`;
}

function hotspots(stats: RunStats): string {
  const byFile = new Map<string, GroupedIssue[]>();
  for (const issue of stats.issues) byFile.set(issue.file, [...(byFile.get(issue.file) ?? []), issue]);
  const rows = [...byFile.entries()]
    .map(([file, issues]) => ({ file, issues, worst: SEVERITY_ORDER.find((severity) => issues.some((issue) => issue.severity === severity)) ?? "LOW" }))
    .sort((a, b) => b.issues.length - a.issues.length || SEVERITY_ORDER.indexOf(a.worst) - SEVERITY_ORDER.indexOf(b.worst) || a.file.localeCompare(b.file))
    .slice(0, MAX_HOTSPOTS);
  const total = stats.issues.length;
  const blockers = stats.criticalSecurityCount;
  const head = `<div class="panel-head"><div><h2>Failure Hotspots by Suite &amp; Severity</h2><p>Root-cause concentration across files and diagnostic layers</p></div>${
    blockers ? `<span class="pill lg c-red">${blockers} Security Blocker${blockers === 1 ? "" : "s"}</span>` : ""
  }</div>`;
  if (!rows.length) return `<div class="panel" id="hotspots">${head}<p class="note">No failures to concentrate.</p></div>`;
  return `<div class="panel" id="hotspots">
        ${head}
        <ul class="hot-list">${rows
          .map(({ file, issues, worst }) => {
            const healable = issues.every((issue) => issue.healable);
            const tests = new Set(issues.map((issue) => issue.testId)).size;
            const diagnostics = issues.reduce((sum, issue) => sum + issue.diagnostics.length, 0);
            const share = pct(issues.length, total);
            const tone = healable ? "MEDIUM" : worst;
            const includes = issues.slice(0, 2).map((issue) => `<span class="mono sev-text-${issue.severity}">${esc(issue.title)} (:${issue.line})</span>`).join(" • ");
            return `<li class="hot-card">
            <div class="row"><span class="file">${esc(file)}</span>${healable ? tagPill("HEALABLE") : `<span class="pill ${worst === "CRITICAL" ? "c-red" : worst === "LOW" ? "c-sky" : "c-amber"}">${worst}</span>`}</div>
            <span class="count sev-text-${tone}">${tests} test${tests === 1 ? "" : "s"} / ${diagnostics} diagnostic${diagnostics === 1 ? "" : "s"} (${share}%)</span>
            <span class="bar" aria-hidden="true"><span class="sev-bar-${tone}" style="width:${share}%"></span></span>
            <div class="includes"><span>Includes: ${includes}${issues.length > 2 ? ` • ${issues.length - 2} more` : ""}</span><button type="button" class="linkish" data-open-from="issue:${esc(issues[0].groupId)}">Inspect →</button></div>
          </li>`;
          })
          .join("")}</ul>
      </div>`;
}

function searchBlob(test: TestSnapshot, issue?: GroupedIssue): string {
  return [
    test.title, test.titlePath.join(" "), test.file, test.project, test.rootCause?.title,
    test.attempts.at(-1)?.errorMessage?.split("\n")[0],
    issue?.groupId, issue ? location(issue.file, issue.line) : undefined, ...(issue?.diagnostics.map((item) => item.hash) ?? []),
  ].filter(Boolean).join(" ").toLowerCase();
}

/** One-line description for a card: the expected/actual pair when short, else the root cause symptom. */
function cardSummary(test: TestSnapshot, issue: GroupedIssue): string {
  const { expected, actual } = issue.diff ?? {};
  const short = (value?: string) => value !== undefined && !value.includes("\n") && value.length <= 80;
  if (issue.primaryCategory !== "LOCATOR" && short(expected) && short(actual)) {
    return `The check expected “${unquote(expected!)}” but got “${unquote(actual!)}”.`;
  }
  return test.rootCause?.symptom || issue.diagnostics[0]?.summary || "Failed.";
}

function unquote(value: string): string {
  return value.replace(/^"(.*)"$/, "$1");
}

function stabilityHint(test: TestSnapshot, history: RunHistoryEntry[]): string {
  const runs = stabilityRuns(test, history);
  const unstable = runs.filter((run) => run.status === "flaky" || run.status === "failed").length;
  return runs.length > 1 ? `Flaky test detected across ${unstable} of last ${runs.length} runs.` : "Failed first, passed on retry.";
}

function itemCard(item: Item, cluster: ClusterSnapshot | undefined, history: RunHistoryEntry[], current: boolean): string {
  const { test, issue } = item;
  const status = itemStatus(test);
  const tags = issue?.tags ?? [];
  const frame = issue?.codeFrame;
  const failLine = frame?.lines[frame.failLine - frame.startLine]?.trim();
  let summary: string;
  let code = "";
  let hint: string;
  if (issue) {
    const retried = test.attempts.find((attempt) => attempt.status === "passed");
    summary = status === "failed" ? cardSummary(test, issue) : `Passed on retry #${retried?.retry ?? 1} after: ${cardSummary(test, issue)}`;
    if (failLine) code = `<span class="codeline ${status === "failed" ? "bad" : "good"}">${status === "failed" ? "- " : "✓ "}${esc(failLine)}</span>`;
    hint = status === "failed" ? FAIL_HINT : status === "healed" ? "Healed: review the applied patch before merging." : stabilityHint(test, history);
  } else if (status === "skipped") {
    summary = "Skipped: this test did not run.";
    hint = "Not run.";
  } else if (test.expectedStatus === "failed" && test.status === "failed") {
    summary = "Failed as expected (test.fail()).";
    hint = "Known failure.";
  } else {
    summary = `All assertions passed in ${test.attempts.length} attempt${test.attempts.length === 1 ? "" : "s"}.`;
    hint = "Healthy check.";
  }
  return `<li data-item="${esc(item.key)}" data-kind="${issue ? "issue" : "test"}" data-status="${status}" data-tags="${tags.join(" ")}" data-cluster="${esc(cluster?.id ?? "")}" data-search="${esc(searchBlob(test, issue))}">
        <button type="button" class="item" data-open="${esc(item.key)}"${current ? ` aria-current="true"` : ""}>
          <span class="row"><span class="title">${esc(test.title)}</span><span class="pills">${issue?.healable ? tagPill("HEALABLE") : ""}${statusPill(status)}</span></span>
          <span class="chips">${tags.map(tagPill).join("")}<span class="loc" title="${esc(location(issue?.file ?? test.file, issue?.line ?? test.line))}">${esc(location(issue?.file ?? test.file, issue?.line ?? test.line))}</span>${
            issue ? issue.diagnostics.map((item) => `<span class="hashchip">${esc(item.hash)}</span>`).join("") : `<span class="hashchip">${esc(test.project)}</span>`
          }</span>
          <span class="summary">${esc(summary)}</span>
          ${code}
          <span class="foot"><span>${esc(hint)}</span><span class="mono">${fmtMs(test.durationMs)}</span></span>
        </button></li>`;
}

function rawCard(raw: RawDiagnostic, test: TestSnapshot | undefined, cluster: ClusterSnapshot | undefined): string {
  if (!test) return "";
  const status = itemStatus(test);
  const key = `issue:${raw.groupId}`;
  return `<li data-item="raw:${esc(raw.hash)}" data-kind="raw" data-status="${status}" data-tags="${raw.category}" data-cluster="${esc(cluster?.id ?? "")}" data-search="${esc(`${searchBlob(test)} ${raw.hash.toLowerCase()} ${raw.groupId.toLowerCase()} ${raw.summary.toLowerCase()}`)}" hidden>
        <button type="button" class="item" data-open="${esc(key)}" data-hash="${esc(raw.hash)}">
          <span class="row"><span class="title">${esc(test.title)}</span><span class="pills">${statusPill(status)}</span></span>
          <span class="chips">${tagPill(raw.category)}<span class="loc">${esc(location(raw.file, raw.line))}</span><span class="hashchip">${esc(raw.hash)}</span><span class="hashchip">retry ${raw.retry}</span></span>
          <span class="summary">${esc(raw.summary)}</span>
          ${raw.codeSnippet ? `<span class="codeline bad">- ${esc(raw.codeSnippet)}</span>` : ""}
          <span class="foot"><span>Raw diagnostic · part of root cause ${esc(raw.groupId)}</span><span class="mono">${fmtMs(test.durationMs)}</span></span>
        </button></li>`;
}
