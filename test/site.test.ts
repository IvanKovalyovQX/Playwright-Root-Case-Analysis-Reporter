import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { appendHistory, baselineDuration, historyEntry, lastNStatuses, readHistory } from "../src/history";
import { renderIndex } from "../src/site";
import { runStats } from "../src/stats";
import type { ClusterSnapshot, ReportPayload, RunHistoryEntry, TestSnapshot } from "../src/types";

const snapshot = (extra: Partial<TestSnapshot>): TestSnapshot => ({
  id: "t", title: "t", titlePath: [], file: "tests/a.test.ts", project: "e2e", tags: [], expectedStatus: "passed",
  status: "passed", flaky: false, durationMs: 1, attempts: [], ...extra,
});
const cluster = (id: string, title: string, testIds: string[]): ClusterSnapshot => ({
  id, category: "locator", layer: "test", title, symptom: "", summary: "", confidence: 90, count: testIds.length,
  impact: 1, nextSteps: [], avoid: [], evidence: [], testIds,
});
const payload = (tests: TestSnapshot[], extra: Partial<ReportPayload> = {}): ReportPayload => ({
  title: "Root cause report", generatedAt: "2026-11-22T11:20:05.575Z", durationMs: 8_400, status: "passed",
  totals: { tests: tests.length, passed: 0, failed: 0, flaky: 0, skipped: 0, timedOut: 0, interrupted: 0 },
  clusters: [], tests, ...extra,
});

test("one card per suite with its status, numbers and link; uses the report's styles", () => {
  const api = payload([snapshot({ id: "a" }), snapshot({ id: "k", status: "failed", expectedStatus: "failed" })]);
  const e2e = payload(
    [snapshot({ id: "f", status: "failed" }), snapshot({ id: "p" })],
    { status: "failed", clusters: [cluster("c1", "Locator did not match the page", ["f"])] },
  );
  const html = renderIndex(
    [{ name: "api", href: "api/", payload: api }, { name: "e2e", href: "e2e/", payload: e2e }],
    { runLabel: "Run #42", runUrl: "https://github.com/o/r/actions/runs/1", commit: "d64513d47f0d", commitUrl: "https://github.com/o/r/commit/d64513d" },
  );
  assert.match(html, /--bg: #0b0f14/, "reuses the report stylesheet");
  assert.match(html, /class="mark"/);
  assert.match(html, /1 of 2 suites failing/);
  assert.match(html, /<a class="card suite" href="api\/"[^>]*>[\s\S]*?API tests[\s\S]*?badge pass">passed/);
  assert.match(html, /href="e2e\/"[\s\S]*?E2E tests[\s\S]*?badge fail">1 failing/);
  assert.match(html, /<span>Known<\/span><strong>1<\/strong>/, "test.fail() counted as known, not failed");
  assert.match(html, /Locator did not match the page/);
  assert.match(html, /2 tests · 8\.4s · 2026-11-22 11:20 UTC/);
  assert.match(html, /<a href="https:\/\/github\.com\/o\/r\/actions\/runs\/1">Run #42<\/a>/);
  assert.match(html, /<code>d64513d<\/code>/);
  assert.match(html, /localStorage\.getItem\("rca-theme"\)/, "shares the theme setting with the report pages");
});

test("a suite that did not run is shown, not linked", () => {
  const html = renderIndex([{ name: "api", href: "api/", payload: payload([snapshot({})]) }, { name: "e2e", href: "e2e/" }]);
  assert.match(html, /suite-missing[\s\S]*?E2E tests[\s\S]*?not run/);
  assert.doesNotMatch(html, /href="e2e\/"/);
});

test("only the top root causes are listed", () => {
  const tests = ["a", "b", "c", "d", "e"].map((id) => snapshot({ id, status: "failed" }));
  const html = renderIndex([{ name: "e2e", href: "e2e/", payload: payload(tests, {
    status: "failed", clusters: tests.map((item, index) => cluster(`c${index}`, `Cause ${index}`, [item.id])),
  }) }]);
  assert.match(html, /Cause 2/);
  assert.doesNotMatch(html, /Cause 3/);
  assert.match(html, /\+2 more root causes/);
});

test("text is escaped and only http(s) links are rendered", () => {
  const html = renderIndex(
    [{ name: "e2e", label: "<img src=x onerror=alert(1)>", href: "e2e/", payload: payload([snapshot({ id: "x", status: "failed" })], {
      status: "failed", clusters: [cluster("c", "<script>alert(1)</script>", ["x"])],
    }) }],
    { runLabel: "Run", runUrl: "javascript:alert(1)" },
  );
  assert.doesNotMatch(html, /<img src=x|<script>alert|javascript:/);
  assert.match(html, /&lt;script&gt;/);
});

test("rca-site copies each report and writes the landing page", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "rca-site-"));
  try {
    const report = path.join(base, "api-report");
    fs.mkdirSync(path.join(report, "attachments"), { recursive: true });
    fs.writeFileSync(path.join(report, "index.html"), "<html>report</html>");
    fs.writeFileSync(path.join(report, "attachments", "a.png"), "png");
    fs.writeFileSync(path.join(report, "data.json"), JSON.stringify(payload([snapshot({})])));
    const cli = path.join(__dirname, "..", "src", "site-cli.js");
    const out = path.join(base, "site");
    const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

    const ok = run("--out", out, "--suite", `api=${report}`, "--suite", `e2e=${path.join(base, "missing")}`, "--run-label", "Run #7");
    assert.equal(ok.status, 0, ok.stderr);
    assert.ok(fs.existsSync(path.join(out, "api", "attachments", "a.png")), "report copied with attachments");
    const index = fs.readFileSync(path.join(out, "index.html"), "utf8");
    assert.match(index, /href="api\/"/);
    assert.match(index, /E2E tests[\s\S]*?not run/);

    assert.equal(run("--out", path.join(base, "empty"), "--suite", `e2e=${path.join(base, "missing")}`).status, 1, "nothing to publish");
    assert.equal(run("--out", out, "--suite", "../evil=/tmp").status, 2, "suite names cannot be paths");
    assert.equal(run("--suite", `api=${report}`).status, 2, "--out is required");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("rca-site: all options reach the page; broken or foreign data.json counts as 'not run'; argument errors", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "rca-site-opts-"));
  const cli = path.join(__dirname, "..", "src", "site-cli.js");
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  const report = (name: string, data: string) => {
    const dir = path.join(base, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), "<html></html>");
    fs.writeFileSync(path.join(dir, "data.json"), data);
    return dir;
  };
  try {
    const good = report("good", JSON.stringify(payload([snapshot({})], { status: "passed" })));
    const foreign = report("foreign", JSON.stringify({ hello: "world" }));
    const broken = report("broken", "{not json");
    const out = path.join(base, "site");
    const ok = run("--out", out, "--suite", `api=${good}`, "--suite", `e2e=${foreign}`, "--suite", `ui=${broken}`,
      "--title", "Nightly", "--run-label", "Run #9", "--run-url", "https://ci.test/9", "--commit", "abcdef1234", "--commit-url", "https://ci.test/c/abcdef1");
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stderr + ok.stdout, /is not an RCA report/);
    assert.match(ok.stderr + ok.stdout, /cannot read .*data\.json/);
    const index = fs.readFileSync(path.join(out, "index.html"), "utf8");
    assert.match(index, /<title>Nightly<\/title>/);
    assert.match(index, /<a href="https:\/\/ci\.test\/9">Run #9<\/a>/);
    assert.match(index, /<a href="https:\/\/ci\.test\/c\/abcdef1"><code>abcdef1<\/code><\/a>/);
    assert.equal((index.match(/<span class="badge">not run<\/span>/g) ?? []).length, 2, "the foreign and the broken report are shown as not run");
    assert.match(run("--out").stderr, /--out needs a value/);
    assert.match(run("--out", out, "--bogus", "x").stderr, /unknown option --bogus/);
    assert.match(run("--suite", `api=${good}`).stderr, /--out is required/);
    assert.match(run("--out", out).stderr, /at least one --suite/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

const entry = (runId: string, statuses: RunHistoryEntry["statuses"], extra: Partial<RunHistoryEntry> = {}): RunHistoryEntry => ({
  runId, generatedAt: `2026-11-${runId.padStart(2, "0")}T00:00:00.000Z`, durationMs: 1000, tests: Object.keys(statuses).length,
  passed: Object.values(statuses).filter((status) => status === "passed").length,
  failed: Object.values(statuses).filter((status) => status === "failed").length, flaky: 0, skipped: 0,
  statuses, durations: Object.fromEntries(Object.keys(statuses).map((id) => [id, 1000])), ...extra,
});

test("history: rolling 7-run stability per test, deduplicated and capped runs, duration baseline", () => {
  let history: RunHistoryEntry[] = [];
  for (let run = 1; run <= 25; run += 1) history = appendHistory(history, entry(String(run), { a: run % 3 ? "passed" : "failed", ...(run > 20 ? { b: "flaky" as const } : {}) }));
  assert.equal(history.length, 20, "capped at the last 20 runs");
  assert.equal(history[0].runId, "6");
  history = appendHistory(history, entry("25", { a: "passed" }));
  assert.equal(history.filter((item) => item.runId === "25").length, 1, "a run id is never duplicated");
  assert.deepEqual(lastNStatuses(history, "a").map((item) => item.status), ["passed", "passed", "failed", "passed", "passed", "failed", "passed"]);
  assert.deepEqual(lastNStatuses(history, "a").map((item) => item.runId), ["19", "20", "21", "22", "23", "24", "25"]);
  assert.equal(lastNStatuses(history, "b").length, 4, "runs before the test existed are left out");
  assert.equal(baselineDuration(history, "a"), 1000);
  assert.equal(baselineDuration([entry("1", { a: "passed" })], "a"), undefined, "not enough data");
});

test("history: the entry of a report and reading an invalid history.json", () => {
  const report = payload([snapshot({ id: "p" }), snapshot({ id: "f", status: "failed" }), snapshot({ id: "k", status: "passed", flaky: true }), snapshot({ id: "s", status: "skipped" })], { meta: { runId: "42" } });
  const item = historyEntry(report);
  assert.deepEqual([item.runId, item.tests, item.passed, item.failed, item.flaky, item.skipped], ["42", 4, 1, 1, 1, 1]);
  assert.deepEqual(item.statuses, { p: "passed", f: "failed", k: "flaky", s: "skipped" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rca-hist-"));
  try {
    fs.writeFileSync(path.join(dir, "bad.json"), "{nope");
    fs.writeFileSync(path.join(dir, "mixed.json"), JSON.stringify([entry("1", { a: "passed" }), { runId: 5 }, null]));
    assert.deepEqual(readHistory(path.join(dir, "bad.json")), []);
    assert.deepEqual(readHistory(path.join(dir, "missing.json")), []);
    assert.equal(readHistory(path.join(dir, "mixed.json")).length, 1, "invalid entries are dropped");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("run stats: root causes, deduplication ratio, healer and security counts, slowest specs", () => {
  const stats = runStats(payload([
    snapshot({ id: "a", status: "failed", file: "tests/slow.test.ts", durationMs: 9000, attempts: [{ retry: 0, status: "failed", durationMs: 1, startTime: "", steps: [{ title: 'POST "/api/x"', durationMs: 1 }], attachments: [], errorMessage: "Expected: 400\nReceived: 500\nexpect(received).toBe(expected)" }] }),
    snapshot({ id: "b", status: "failed", tags: ["@security"], durationMs: 100, attempts: [{ retry: 0, status: "failed", durationMs: 1, startTime: "", steps: [], attachments: [], errorMessage: "Error: locator.click: Timeout 1ms exceeded.\n  - waiting for getByText('x')" }] }),
    snapshot({ id: "c", durationMs: 200 }),
  ], { status: "failed" }));
  assert.equal(stats.rootCauseCount, 2);
  assert.equal(stats.rawDiagnostics.length, 3);
  assert.equal(Math.round(stats.deduplicationRatio * 100), 33);
  assert.deepEqual([stats.healableCount, stats.guardrailLockedCount, stats.criticalSecurityCount], [0, 2, 1]);
  assert.deepEqual(stats.slowestSpecs.map((spec) => [spec.file, spec.durationMs, spec.tests]), [["tests/slow.test.ts", 9000, 1], ["tests/a.test.ts", 300, 2]]);
  assert.equal(stats.p95DurationMs, 9000);
  assert.equal(stats.avgDurationMs, 3100);
});

test("rca-site --previous merges history.json and re-renders the suite page with the trend", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "rca-site-hist-"));
  const cli = path.join(__dirname, "..", "src", "site-cli.js");
  try {
    const report = path.join(base, "api-report");
    fs.mkdirSync(report, { recursive: true });
    const current = payload([snapshot({ id: "a" })], { meta: { runId: "3" }, generatedAt: "2026-11-03T00:00:00.000Z" });
    fs.writeFileSync(path.join(report, "index.html"), "<html>old</html>");
    fs.writeFileSync(path.join(report, "data.json"), JSON.stringify(current));
    fs.writeFileSync(path.join(report, "history.json"), JSON.stringify([historyEntry(current)]));
    const previous = path.join(base, "previous");
    fs.mkdirSync(path.join(previous, "api"), { recursive: true });
    fs.writeFileSync(path.join(previous, "api", "history.json"), JSON.stringify([entry("1", { a: "failed" }), entry("2", { a: "passed" })]));
    const out = path.join(base, "site");
    const run = spawnSync(process.execPath, [cli, "--out", out, "--suite", `api=${report}`, "--previous", previous], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /3 runs of history/);
    const history = JSON.parse(fs.readFileSync(path.join(out, "api", "history.json"), "utf8")) as RunHistoryEntry[];
    assert.deepEqual(history.map((item) => item.runId), ["1", "2", "3"]);
    const page = fs.readFileSync(path.join(out, "api", "index.html"), "utf8");
    assert.match(page, /Run History &amp; Pass Rate Trend/);
    assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /<ol class="run-strip" aria-label="Last 3 runs">/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
