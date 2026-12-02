import { css, escapeHtml, fmtMs } from "./html";
import { runStats } from "./stats";
import type { ReportPayload, RunHistoryEntry } from "./types";

/**
 * Landing page for a published set of RCA reports (one per test suite, e.g. GitHub Pages: /api/, /e2e/).
 * Uses the report's own stylesheet and theme, so it looks like the report pages it links to.
 * Static HTML; the only script is the theme toggle (shares the report's "rca-theme" setting).
 */

export type SiteSuite = {
  /** Folder name and id, e.g. "api". */
  name: string;
  /** Display name; defaults to "<NAME> tests" (API tests, E2E tests). */
  label?: string;
  /** Link to the suite's report, e.g. "api/". */
  href: string;
  /** The suite's data.json; undefined when the suite did not run. */
  payload?: ReportPayload;
  /** The suite's run history (history.json), oldest first: shown as a strip of recent runs. */
  history?: RunHistoryEntry[];
};

export type SiteOptions = {
  title?: string;
  /** e.g. "Run #42" with a link to the CI run. */
  runLabel?: string;
  runUrl?: string;
  /** Commit SHA (shown short) with an optional link. */
  commit?: string;
  commitUrl?: string;
};

const MAX_CAUSES = 3;

export function renderIndex(suites: SiteSuite[], options: SiteOptions = {}): string {
  const title = options.title ?? "Root cause reports";
  const ran = suites.filter((suite) => suite.payload);
  const failing = ran.filter((suite) => !runStats(suite.payload!).ok).length;
  const overall = !ran.length ? "No reports" : failing ? `${failing} of ${ran.length} suites failing` : "All suites passing";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${css()}${indexCss()}</style>
  <script>${themeBoot()}</script>
</head>
<body>
  <a class="skip-link" href="#suites">Skip to test suites</a>
  <header class="topbar">
    <div class="brand">
      <span class="mark" aria-hidden="true"></span>
      <div>
        <p class="eyebrow">Playwright reporter</p>
        <h1>${escapeHtml(title)}</h1>
      </div>
    </div>
    <div class="top-actions">
      <p class="meta">${runMeta(options)}</p>
      <button type="button" class="ghost" id="theme-toggle" aria-label="Switch color theme">Theme</button>
    </div>
  </header>

  <main>
    <div class="section-head index-head">
      <h2>Test suites</h2>
      <p>${escapeHtml(overall)}. Open a suite to see its root causes, failed tests, screenshots and traces.</p>
    </div>
    <section id="suites" class="suites" aria-label="Test suites">
      ${suites.map(suiteCard).join("\n      ")}
    </section>
  </main>
  <script>${themeToggle()}</script>
</body>
</html>`;
}

function suiteCard(suite: SiteSuite): string {
  const label = escapeHtml(suite.label ?? `${suite.name.toUpperCase()} tests`);
  if (!suite.payload) {
    return `<div class="card suite suite-missing">
        <div class="row"><h3>${label}</h3><span class="badge">not run</span></div>
        <p class="muted">This suite did not run in this pipeline, so there is no report.</p>
      </div>`;
  }
  const payload = suite.payload;
  const stats = runStats(payload);
  const status = stats.ok
    ? `<span class="badge pass">passed</span>`
    : `<span class="badge fail">${stats.failing.length} failing</span>`;
  const passRate = stats.tests ? Math.round((stats.passed / stats.tests) * 100) : 0;
  const kpis: Array<[string, number, string]> = [
    ["Passed", stats.passed, "pass"],
    ["Failed", stats.failed + stats.timedOut, "fail"],
    ["Known", stats.knownFailures, "warn"],
    ["Flaky", stats.flaky, "warn"],
    ["Skipped", stats.skipped, ""],
  ];
  const causes = stats.clusters.slice(0, MAX_CAUSES);
  const more = stats.clusters.length - causes.length;
  return `<a class="card suite" href="${escapeHtml(suite.href)}" aria-label="${label}: open report">
        <div class="row"><h3>${label}</h3>${status}</div>
        <p class="muted">${stats.tests} tests · ${fmtMs(payload.durationMs)} · ${escapeHtml(formatDate(payload.generatedAt))}</p>
        <div class="mini-kpis">${kpis
          .map(([name, value, cls]) => `<div class="kpi ${value ? cls : ""}"><span>${name}</span><strong>${value}</strong></div>`)
          .join("")}</div>
        <div class="meter pass-meter" role="img" aria-label="${passRate}% passed"><span style="width:${passRate}%"></span></div>
        ${stats.rootCauseCount ? `<p class="muted">${stats.rootCauseCount} root cause${stats.rootCauseCount === 1 ? "" : "s"} from ${stats.rawDiagnostics.length} diagnostics · ${stats.healableCount} healable${stats.criticalSecurityCount ? ` · <span class="badge fail">${stats.criticalSecurityCount} critical</span>` : ""}</p>` : ""}
        ${runStrip(suite.history ?? [])}
        ${
          causes.length
            ? `<ul class="causes">${causes
                .map((cause) => `<li><span class="badge fail">${cause.count}</span> ${escapeHtml(cause.title)}</li>`)
                .join("")}${more > 0 ? `<li class="muted">+${more} more root causes</li>` : ""}</ul>`
            : `<p class="muted causes-none">No root causes: nothing failed unexpectedly.</p>`
        }
        <span class="open">Open report <span aria-hidden="true">→</span></span>
      </a>`;
}

/** Last runs as dots, oldest first: green when nothing failed, amber when only flaky, red with failures. */
function runStrip(history: RunHistoryEntry[]): string {
  const runs = history.slice(-10);
  if (runs.length < 2) return "";
  const dots = runs.map((run) => {
    const state = run.failed ? "fail" : run.flaky ? "warn" : "pass";
    const label = `${/^\d+$/.test(run.runId) ? `#${run.runId}` : formatDate(run.generatedAt)}: ${run.failed} failed, ${run.flaky} flaky of ${run.tests}`;
    return `<li class="${state}" title="${escapeHtml(label)}"><span class="sr-only">${escapeHtml(label)}</span></li>`;
  });
  return `<ol class="run-strip" aria-label="Last ${runs.length} runs">${dots.join("")}</ol>`;
}

function runMeta(options: SiteOptions): string {
  const parts: string[] = [];
  if (options.runLabel) parts.push(link(options.runLabel, options.runUrl));
  if (options.commit) parts.push(link(options.commit.slice(0, 7), options.commitUrl, true));
  return parts.join(" · ");
}

function link(text: string, href?: string, code = false): string {
  const inner = code ? `<code>${escapeHtml(text)}</code>` : escapeHtml(text);
  return href && /^https?:\/\//.test(href) ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Apply the saved theme before first paint (no flash). Same setting as the report pages. */
function themeBoot(): string {
  return `try{var t=localStorage.getItem("rca-theme")||(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark");document.documentElement.dataset.theme=t;}catch(e){}`;
}

function themeToggle(): string {
  return `
(function () {
  var button = document.getElementById("theme-toggle");
  function apply(theme) {
    document.documentElement.dataset.theme = theme;
    button.setAttribute("aria-pressed", String(theme === "light"));
    button.textContent = theme === "light" ? "Dark" : "Light";
    try { localStorage.setItem("rca-theme", theme); } catch (e) {}
  }
  apply(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  button.addEventListener("click", function () {
    apply(document.documentElement.dataset.theme === "light" ? "dark" : "light");
  });
})();`;
}

function indexCss(): string {
  return `
.index-head { margin-top: 22px; }
.suites { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; padding-bottom: 64px; }
a.card { text-decoration: none; }
.card.suite { display: flex; flex-direction: column; gap: 10px; padding: 18px; }
.card.suite h3 { font-size: 20px; letter-spacing: -.02em; margin: 0; }
.mini-kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.mini-kpis .kpi { min-height: 0; padding: 10px; border-radius: 12px; background: var(--surface-2); }
.mini-kpis .kpi strong { font-size: 20px; }
.pass-meter { margin-top: 0; }
.pass-meter > span { background: var(--pass); }
.causes { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; font-size: 13px; }
.causes .badge { margin-right: 6px; }
.open { margin-top: auto; color: var(--accent); font-weight: 600; font-size: 14px; }
[data-theme="light"] .open { color: #5b46d6; }
.card.suite:hover .open { text-decoration: underline; }
.card:focus-visible { outline: 2px solid var(--info); outline-offset: 2px; }
.suite-missing { cursor: default; opacity: .7; }
.suite-missing:hover { border-color: var(--line); }
.meta a { color: inherit; }
.run-strip { list-style: none; display: flex; gap: 4px; margin: 0; padding: 0; }
.run-strip li { width: 12px; height: 12px; border-radius: 50%; background: var(--pass); }
.run-strip li.fail { background: var(--fail); }
.run-strip li.warn { background: var(--warn); }
@media (max-width: 520px) { .mini-kpis { grid-template-columns: repeat(3, 1fr); } }
`;
}
