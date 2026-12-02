import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { analyzeFailure, clusterFailures, groupIssues } from "../src/analyze";
import { historyEntry } from "../src/history";
import { renderReport } from "../src/html";
import type { AttemptSnapshot, ReportPayload, RunHistoryEntry, TestSnapshot } from "../src/types";

const attempt = (extra: Partial<AttemptSnapshot> = {}): AttemptSnapshot => ({
  retry: 0, status: "failed", durationMs: 1000, startTime: "", steps: [], attachments: [], ...extra,
});

const snapshot = (extra: Partial<TestSnapshot>): TestSnapshot => ({
  id: "t", title: "t", titlePath: [], file: "tests/a.test.ts", line: 3, project: "e2e", tags: [], expectedStatus: "passed",
  status: "passed", flaky: false, durationMs: 1500, attempts: [attempt({ status: "passed" })], ...extra,
});

const API_MESSAGE = "Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 400\nReceived: 500";

/** A realistic report: payload built like the reporter does (root causes, clusters, grouped issues). */
function payload(): ReportPayload {
  const tests: TestSnapshot[] = [
    snapshot({
      id: "api", title: "<b>duplicate</b> registration is rejected", project: "api", status: "failed", file: "tests/api/registration.api.test.ts", line: 200,
      attempts: [attempt({
        errorMessage: API_MESSAGE, errorLocation: "tests/api/registration.api.test.ts:206:31",
        errorSnippet: "  205 |   const response = await post();\n> 206 |   expect(response.status()).toBe(400);\n      |                             ^",
        steps: [{ title: 'POST "/api/register"', category: "pw:api", durationMs: 40, offsetMs: 0, depth: 0 }, { title: "expect.toBe", category: "expect", durationMs: 1, offsetMs: 41, depth: 0, error: "x" }],
        textAttachments: [{ name: "response", contentType: "application/json", kind: "response", text: '{"message":"</script><script>alert(1)</script>"}', truncated: false }],
      })],
    }),
    snapshot({
      id: "loc", title: "adds to cart", status: "failed", file: "tests/cart.test.ts", line: 5,
      attempts: [attempt({
        errorMessage: "Error: locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Add' })",
        errorLocation: "tests/cart.test.ts:6:9", attachments: [{ name: "screenshot", contentType: "image/png", kind: "screenshot", src: "attachments/loc.png" }],
      })],
    }),
    snapshot({
      id: "flaky", title: "dashboard loads", flaky: true,
      attempts: [attempt({ errorMessage: "Error: locator.click: Timeout 5000ms exceeded.\n  - waiting for getByText('x')", errorLocation: "tests/a.test.ts:4:3" }), attempt({ retry: 1, status: "passed" })],
    }),
    snapshot({ id: "pass", title: "passes", durationMs: 400 }),
    snapshot({ id: "skip", title: "skipped one", status: "skipped", expectedStatus: "skipped", attempts: [], durationMs: 0 }),
  ];
  for (const item of tests) {
    const failed = [...item.attempts].reverse().find((a) => a.status === "failed");
    item.rootCause = failed ? analyzeFailure(item, failed) : undefined;
  }
  return {
    title: "Report <script>", generatedAt: "2026-01-01T00:00:00.000Z", durationMs: 65_000, status: "failed", baseURL: "https://shop.test/", workers: 4,
    meta: { runId: "148", branch: "main", commit: "8f3a91c0aa" },
    totals: { tests: 5, passed: 1, failed: 2, flaky: 1, skipped: 1, timedOut: 0, interrupted: 0 },
    clusters: clusterFailures(tests), tests, ...groupIssues(tests, { readSource: false }),
  };
}

function history(data: ReportPayload): RunHistoryEntry[] {
  const entries = [146, 147].map((run, i) => ({ ...historyEntry(data), runId: String(run), generatedAt: `2025-12-3${i}T00:00:00.000Z`, passed: 4, failed: 0, statuses: { api: "passed" as const, loc: "passed" as const } }));
  return [...entries, historyEntry(data)];
}

test("the report is static-first: run card, KPIs, hotspots and failing cards render without JavaScript", () => {
  const data = payload();
  const html = renderReport(data);
  assert.match(html, /<title>Report &lt;script&gt;<\/title>/);
  assert.match(html, /Run #148<\/span><span class="pill lg c-red">FAILED \(3 Root Causes\)<\/span>/);
  assert.match(html, /Branch: <b>main<\/b> <span class="mono">\(commit 8f3a91c\)<\/span>/);
  assert.match(html, /Workers: <b>4<\/b>/);
  assert.match(html, /20%<small>\(1\/5 passed\)<\/small>/, "pass rate counts strictly passed tests of all tests");
  assert.match(html, /3 Root Causes<\/div>\s*<p>from <b>4<\/b> raw diagnostic events/, "4 diagnostics grouped into 3 root causes");
  assert.match(html, /1 paired <span class="mono"[^>]*>API\+ASSERTION<\/span> deduplicated/);
  assert.ok(/2 Candidates<\/strong><span title="tests\/a\.test\.ts:4">a\.test\.ts:4<\/span>/.test(html), "both pure locator drifts (failed and flaky) are healer candidates");
  assert.match(html, /tests\/api\/registration\.api\.test\.ts<\/span><span class="pill c-amber">HIGH/, "hotspot with worst severity");
  assert.match(html, /&lt;b&gt;duplicate&lt;\/b&gt; registration is rejected/, "titles are escaped");
  assert.match(html, /The check expected “400” but got “500”\./);
  assert.match(html, /- expect\(response\.status\(\)\)\.toBe\(400\);/, "failing source line from Playwright's snippet");
  assert.match(html, /<img src="attachments\/loc\.png"/);
  assert.doesNotMatch(html, /<script>alert/, "payloads are escaped");
});

test("the inspector shows the triage banner, guardrail, expected vs. actual and the source frame", () => {
  const html = renderReport(payload());
  const panel = html.slice(html.indexOf('data-panel="issue:'), html.indexOf("</section>", html.indexOf('data-panel="issue:')));
  assert.match(panel, /Triage classification: High · product regression \/ /);
  assert.match(panel, /Healer Guardrail: Blocked by Guardrail: Backend \/ API failure/);
  assert.match(panel, /<h4>Expected<\/h4><pre>400<\/pre>[\s\S]*<h4>Actual \(Regression\)<\/h4><pre>500<\/pre>/);
  assert.match(panel, /<span class="fail"><i>206<\/i>  expect\(response\.status\(\)\)\.toBe\(400\);<\/span>/);
  assert.match(panel, /Network &amp; Payload/, "API issues get the network tab");
  assert.match(panel, /Response Body/);
  assert.match(panel, /data-copy="### \[HIGH\]/, "Jira / GitHub issue text");
});

test("both grouped and raw views are rendered; raw cards keep every hash", () => {
  const data = payload();
  const html = renderReport(data);
  const grouped = html.match(/data-kind="issue"/g) ?? [];
  const raw = html.match(/data-kind="raw"/g) ?? [];
  assert.equal(grouped.length, data.issues!.length);
  assert.equal(raw.length, data.rawDiagnostics!.length);
  for (const item of data.rawDiagnostics!) assert.match(html, new RegExp(`data-item="raw:${item.hash}"`));
  assert.match(html, /data-kind="raw"[^>]*hidden>/, "raw view hidden until the toggle is switched off");
});

test("embedded report data and Markdown cannot close the script tag", () => {
  const html = renderReport(payload());
  const data = html.match(/<script type="application\/json" id="report-data">([\s\S]*?)<\/script>/)![1];
  assert.doesNotMatch(data, /<\/script>/i);
  const parsed = JSON.parse(data) as ReportPayload;
  assert.match(parsed.tests[0].attempts[0].textAttachments![0].text, /<\/script><script>alert\(1\)<\/script>/, "the data itself is unchanged");
  assert.equal(parsed.issues!.length, 3, "grouped issues are serialized");
  const md = JSON.parse(html.match(/<script type="application\/json" id="summary-md">([\s\S]*?)<\/script>/)![1]) as string;
  assert.match(md, /### Root causes \(3, deduplicated from 4 diagnostics\)/);
});

test("history adds the trend chart, the pass-rate delta and 7-run stability", () => {
  const data = payload();
  const html = renderReport(data, { history: history(data) });
  assert.match(html, /Run History &amp; Pass Rate Trend/);
  assert.equal((html.match(/class="run-bar/g) ?? []).length, 3);
  assert.match(html, /-60% vs #147/, "pass rate dropped from 80% to 20%");
  assert.match(html, /3-Run Stability History \(#146 → #148\)/);
  const withoutHistory = renderReport(data);
  assert.match(withoutHistory, /The trend appears from the second run/);
});

test("a run without failures selects the first test and shows the empty hotspots", () => {
  const html = renderReport({ ...payload(), clusters: [], issues: [], rawDiagnostics: [], status: "passed", tests: [snapshot({ id: "p" })], totals: { tests: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, timedOut: 0, interrupted: 0 } });
  assert.match(html, /PASSED<\/span>/);
  assert.match(html, /No failures to concentrate/);
  assert.match(html, /data-filter="all" aria-pressed="true"/);
  assert.match(html, /aria-current="true"/);
});

test("reports from older versions (no issues in data.json) are grouped on the fly", () => {
  const data = payload();
  delete data.issues;
  delete data.rawDiagnostics;
  const html = renderReport(data);
  assert.equal((html.match(/data-kind="issue"/g) ?? []).length, 3);
});

test("the browser script is valid JavaScript", () => {
  const html = renderReport(payload());
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
});

/** Playwright from the project (two levels up), if installed: used to run the report's script for real. */
function chromium(): { launch: () => Promise<any> } | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(require.resolve("@playwright/test", { paths: [path.join(__dirname, "..", "..", "..", "..")] })).chromium;
  } catch {
    return undefined;
  }
}

test("in a browser the report filters, searches, toggles raw diagnostics and switches the inspector", async (t) => {
  const browserType = chromium();
  if (!browserType) return t.skip("@playwright/test not installed in the project");
  let browser;
  try {
    browser = await browserType.launch();
  } catch {
    return t.skip("no browser installed");
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rca-html-"));
  try {
    const data = payload();
    fs.writeFileSync(path.join(dir, "index.html"), renderReport(data, { history: history(data) }));
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(`file://${path.join(dir, "index.html")}`);
    const count = page.locator("#result-count");
    const inspectorTitle = page.locator(".inspect:not([hidden]) h2");

    assert.equal(await count.textContent(), "Showing 2 items (Grouped Root Causes)", "default filter: failed");
    assert.equal(await inspectorTitle.textContent(), "<b>duplicate</b> registration is rejected", "text, not HTML");

    await page.getByRole("button", { name: /^All/ }).click();
    assert.equal(await count.textContent(), "Showing 5 items (Grouped Root Causes)");
    await page.getByRole("button", { name: /^Flaky/ }).click();
    assert.equal(await count.textContent(), "Showing 1 item (Grouped Root Causes)");
    await page.getByRole("button", { name: /^All/ }).click();

    await page.locator("#tag-filters [data-tag=API]").click();
    assert.equal(await count.textContent(), "Showing 1 item (Grouped Root Causes)", "tag filter");
    await page.locator("#tag-filters [data-tag=API]").click();

    const hash = data.issues!.find((issue) => issue.testId === "loc")!.diagnostics[0].hash;
    await page.locator("#search").fill(hash.toLowerCase());
    assert.equal(await count.textContent(), "Showing 1 item (Grouped Root Causes)", "search by hash");
    await page.locator("#search-clear").click();

    await page.locator("#group-toggle").uncheck();
    assert.equal(await count.textContent(), `Showing ${data.rawDiagnostics!.length + 2} items (Raw Diagnostics)`, "raw diagnostics plus passed and skipped tests");
    assert.equal(await page.locator("#group-state").textContent(), `OFF (${data.rawDiagnostics!.length})`);
    await page.locator("#group-toggle").check();

    await page.locator('[data-open="test:pass"]').click();
    assert.equal(await inspectorTitle.textContent(), "passes");
    await page.locator('[data-open^="issue:"]').first().click();
    await page.locator(".inspect:not([hidden]) [role=tab]", { hasText: "Steps & History" }).click();
    assert.match(await page.locator(".inspect:not([hidden]) [role=tabpanel]:not([hidden])").textContent(), /Execution Waterfall[\s\S]*Stability History/);

    await page.locator(".hot-card .linkish").first().click();
    assert.ok(await page.locator(".inspect:not([hidden])").count() === 1, "Inspect → opens a panel");

    await page.locator(".run-bar").first().hover();
    assert.equal(await page.locator('#trend-readout [data-r="run"]').textContent(), "#146", "hover readout");

    const download = page.waitForEvent("download");
    await page.locator("#export-json").click();
    assert.equal((await download).suggestedFilename(), "data.json");

    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.locator("#theme-toggle").click();
    assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), before);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
