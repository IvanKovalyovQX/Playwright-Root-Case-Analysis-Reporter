import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown } from "../src/markdown";
import type { ReportPayload, TestSnapshot } from "../src/types";

const snapshot = (extra: Partial<TestSnapshot>): TestSnapshot => ({
  id: "t", title: "t", titlePath: [], file: "tests/a.test.ts", line: 5, project: "e2e", tags: [], expectedStatus: "passed",
  status: "passed", flaky: false, durationMs: 1, attempts: [], ...extra,
});

const payload = (tests: TestSnapshot[], extra: Partial<ReportPayload> = {}): ReportPayload => ({
  title: "Root cause report", generatedAt: "", durationMs: 75_000, status: "failed",
  totals: { tests: tests.length, passed: 1, failed: 1, flaky: 0, skipped: 0, timedOut: 0, interrupted: 0 },
  clusters: [], tests, ...extra,
});

test("summary lists totals, root causes and failed tests with their project", () => {
  const md = renderMarkdown(payload(
    [
      snapshot({ id: "a", title: "user login", status: "failed", attempts: [{ retry: 0, status: "failed", durationMs: 1, startTime: "", errorMessage: "token=SECRET123", stdout: "Bearer abc", steps: [], attachments: [] }],
        rootCause: { category: "locator", layer: "test", title: "Locator not found", symptom: "", summary: "", confidence: 80, evidence: [], nextSteps: [], avoid: [], signature: "" } }),
      snapshot({ id: "b", title: "ok", project: "api" }),
      snapshot({ id: "c", title: "known defect", project: "api", status: "failed", expectedStatus: "failed" }),
    ],
    { clusters: [{ id: "c1", category: "locator", layer: "test", title: "Locator not found", symptom: "", summary: "Button | renamed\nto Login", confidence: 80, count: 1, impact: 1, nextSteps: ["Run playwright-heal"], avoid: [], evidence: [], testIds: ["a"] }] },
  ), { reportUrl: "https://example.test/report" });
  assert.match(md, /^## ❌ Root cause report — api, e2e/);
  assert.match(md, /\[Open the full RCA report\]\(https:\/\/example\.test\/report\)/);
  assert.match(md, /\| 3 \| 2 \| 1 \| 0 \| 1 \| 0 \| 0 \| 1m 15s \|/, "known failure counts as passed and is shown separately");
  assert.match(md, /Button \\\| renamed to Login/, "pipes escaped, newlines flattened inside table cells");
  assert.match(md, /\| user login \| e2e \| `tests\/a\.test\.ts:5` \| locator \(test\) \|/);
  assert.doesNotMatch(md, /known defect/, "expected failures (test.fail) are not listed as failed");
  assert.doesNotMatch(md, /SECRET123|Bearer/, "no raw error text or stdout");
});

test("a run whose only failure is a known defect (test.fail) is green with no root causes", () => {
  const known = snapshot({ id: "k", title: "known defect", status: "failed", expectedStatus: "failed" });
  const md = renderMarkdown(payload([known, snapshot({})], {
    status: "passed",
    clusters: [{ id: "c", category: "api", layer: "test", title: "API mismatch", symptom: "", summary: "", confidence: 90, count: 1, impact: 1, nextSteps: [], avoid: [], evidence: [], testIds: ["k"] }],
  }));
  assert.match(md, /^## ✅ /);
  assert.match(md, /\| 2 \| 2 \| 0 \| 0 \| 1 \| 0 \| 0 \|/);
  assert.doesNotMatch(md, /Root causes|API mismatch/);
});

test("passing run has a success heading and no failure sections", () => {
  const md = renderMarkdown(payload([snapshot({})], { status: "passed" }));
  assert.match(md, /^## ✅ /);
  assert.doesNotMatch(md, /Root causes|Failed tests/);
});

test("HTML in titles is neutralised", () => {
  const md = renderMarkdown(payload([snapshot({ title: "<img src=x onerror=alert(1)>", status: "failed" })]));
  assert.doesNotMatch(md, /<img/);
  assert.match(md, /&lt;img/);
});

test("root causes are deduplicated first, with severity badges and a collapsed, redacted diff", () => {
  const failing = snapshot({
    id: "r", title: "duplicate registration", status: "failed", file: "tests/api/registration.api.test.ts",
    attempts: [{ retry: 0, status: "failed", durationMs: 1, startTime: "", steps: [{ title: 'POST "/api/register"', durationMs: 1 }], attachments: [],
      errorMessage: 'Error: expect(received).toBe(expected)\n\nExpected: 400\nReceived: "token=SECRET123 ```"',
      errorLocation: "tests/api/registration.api.test.ts:206:5", errorSnippet: "> 206 |   expect(response.status()).toBe(400);" }],
  });
  const drift = snapshot({
    id: "d", title: "adds to cart", status: "failed",
    attempts: [{ retry: 0, status: "failed", durationMs: 1, startTime: "", steps: [], attachments: [], errorMessage: "Error: locator.click: Timeout 10000ms exceeded.\n  - waiting for getByRole('button', { name: 'Add' })" }],
  });
  const md = renderMarkdown(payload([failing, drift]));
  assert.match(md, /### Root causes \(2\)/);
  assert.match(md, /\*\*\[MEDIUM\]\*\* \*\*\[HEALABLE\]\*\* `LOCATOR` \*\*adds to cart\*\*/);
  assert.match(md, /`tests\/api\/registration\.api\.test\.ts:206` · `[0-9A-F]{12}`/);
  assert.match(md, /<details><summary>Diff and source<\/summary>\n\n```text\nexpected: 400\nactual:   "token=\[REDACTED\] '''"\n> 206 \| expect\(response\.status\(\)\)\.toBe\(400\);\n```\n\n<\/details>/);
  assert.doesNotMatch(md, /SECRET123/);
  assert.ok(md.indexOf("### Root causes") < md.indexOf("### Failed tests"), "root causes come first");
});
