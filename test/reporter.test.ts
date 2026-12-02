import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { FullConfig, FullResult, TestCase, TestResult } from "@playwright/test/reporter";
import RcaReporter from "../src/reporter";
import type { ReportPayload } from "../src/types";

type Attachment = TestResult["attachments"][number];

function testCase(id: string, title: string, extra: { project?: string; outcome?: string; expectedStatus?: string; file?: string } = {}): TestCase {
  return {
    id,
    title,
    titlePath: () => ["", extra.project ?? "e2e", "web.test.ts", title],
    location: { file: path.join(process.cwd(), extra.file ?? "tests/web.test.ts"), line: 7, column: 3 },
    parent: { project: () => ({ name: extra.project ?? "e2e" }) },
    tags: ["@smoke"],
    timeout: 30000,
    expectedStatus: extra.expectedStatus ?? "passed",
    outcome: () => extra.outcome ?? "expected",
  } as unknown as TestCase;
}

function result(extra: Partial<TestResult> & { message?: string } = {}): TestResult {
  const error = extra.message ? { message: extra.message, stack: `${extra.message}\n    at tests/web.test.ts:7:3`, location: { file: path.join(process.cwd(), "pages/login.page.ts"), line: 12, column: 5 }, snippet: "> 12 | await this.page.click()" } : undefined;
  return {
    retry: 0,
    status: extra.message ? "failed" : "passed",
    duration: 1500,
    startTime: new Date("2026-01-01T00:00:00Z"),
    error,
    errors: error ? [error, { ...error }] : [],
    steps: [{ title: "open login", category: "test.step", duration: 5, steps: [{ title: "page.goto", category: "pw:api", duration: 4, steps: [] }] }],
    stdout: [],
    stderr: [],
    attachments: [],
    ...extra,
  } as unknown as TestResult;
}

async function withReporter(fn: (ctx: { reporter: RcaReporter; out: string; tmp: string; logs: string[]; errors: string[] }) => Promise<void>, options: { open?: "always" | "never" | "on-failure" } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rca-reporter-"));
  const out = path.join(tmp, "rca-report");
  const logs: string[] = [];
  const errors: string[] = [];
  const log = console.log;
  const error = console.error;
  const ci = process.env.CI;
  console.log = (...args: unknown[]) => void logs.push(args.join(" "));
  console.error = (...args: unknown[]) => void errors.push(args.map(String).join(" "));
  process.env.CI = "1"; // never spawn the report viewer in tests
  try {
    const reporter = new RcaReporter({ outputFolder: out, title: "My RCA", open: options.open ?? "on-failure" });
    reporter.onBegin({ workers: 2, projects: [{ use: { baseURL: "https://shop.test/" } }] } as unknown as FullConfig, {} as never);
    await fn({ reporter, out, tmp, logs, errors });
  } finally {
    console.log = log;
    console.error = error;
    if (ci === undefined) delete process.env.CI;
    else process.env.CI = ci;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const data = (out: string) => JSON.parse(fs.readFileSync(path.join(out, "data.json"), "utf8")) as ReportPayload;

test("the reporter writes data.json, index.html and summary.md with totals, root causes and attempts", async () => {
  await withReporter(async ({ reporter, out, logs }) => {
    assert.equal(reporter.printsToStdio(), false);
    await reporter.onTestEnd(testCase("p", "passes"), result());
    await reporter.onTestEnd(testCase("f", "login fails"), result({
      message: "\u001b[31mError: locator.click: Timeout 5000ms exceeded.\u001b[39m\nCall log:\n  - waiting for getByRole('button', { name: 'Log in' })",
      stdout: ["first line\n", Buffer.from("second line")],
      stderr: ["x".repeat(5000)],
    }));
    await reporter.onEnd({ status: "failed", duration: 4200 } as FullResult);

    const payload = data(out);
    assert.equal(payload.title, "My RCA");
    assert.equal(payload.status, "failed");
    assert.equal(payload.durationMs, 4200);
    assert.equal(payload.workers, 2);
    assert.equal(payload.baseURL, "https://shop.test/");
    assert.deepEqual(payload.totals, { tests: 2, passed: 1, failed: 1, flaky: 0, skipped: 0, timedOut: 0, interrupted: 0 });
    assert.deepEqual(payload.tests.map((item) => item.id), ["f", "p"], "failures first");
    const failed = payload.tests[0];
    assert.equal(failed.file, path.join("tests", "web.test.ts"));
    assert.deepEqual([failed.line, failed.column, failed.project, failed.tags, failed.timeoutMs], [7, 3, "e2e", ["@smoke"], 30000]);
    const attempt = failed.attempts[0];
    assert.doesNotMatch(attempt.errorMessage ?? "", /\u001b/, "colours stripped");
    assert.equal((attempt.errorMessage ?? "").split("Error: locator.click").length, 2, "duplicate errors merged");
    assert.equal(attempt.errorLocation, `${path.join("pages", "login.page.ts")}:12:5`);
    assert.match(attempt.errorSnippet ?? "", /await this\.page\.click/);
    assert.deepEqual(attempt.steps.map((item) => item.title), ["open login", "page.goto"], "nested steps flattened");
    assert.equal(attempt.stdout, "first line\nsecond line");
    assert.equal(attempt.stderr?.length, 4000, "long output trimmed to its end");
    assert.equal(failed.rootCause?.category, "locator");
    assert.equal(payload.clusters.length, 1);

    assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /<title>My RCA<\/title>/);
    assert.match(fs.readFileSync(path.join(out, "summary.md"), "utf8"), /^## ❌ My RCA — e2e/);
    assert.ok(logs.some((line) => /^RCA: 1 root cause$/.test(line)));
    assert.ok(logs.some((line) => /\[test\] Locator did not match the page \(1\)/.test(line)));
    assert.ok(logs.some((line) => line.startsWith("RCA report: ")));
  });
});

test("retries: a failed attempt followed by a pass is flaky and not a root cause", async () => {
  await withReporter(async ({ reporter, out }) => {
    const flaky = testCase("r", "retried", { outcome: "flaky" });
    await reporter.onTestEnd(flaky, result({ message: "Error: locator.click: Timeout\n  - waiting for getByText('x')" }));
    await reporter.onTestEnd(flaky, result({ retry: 1 }));
    await reporter.onEnd({ status: "passed", duration: 1 } as FullResult);
    const payload = data(out);
    assert.deepEqual(payload.totals, { tests: 1, passed: 0, failed: 0, flaky: 1, skipped: 0, timedOut: 0, interrupted: 0 });
    const t = payload.tests[0];
    assert.deepEqual([t.flaky, t.status, t.attempts.length, t.durationMs], [true, "passed", 2, 3000]);
    assert.equal(t.rootCause?.category, "locator", "the failed attempt is still analysed");
    assert.deepEqual(payload.clusters, [], "flaky tests are not failure clusters");
  });
});

test("attachments are copied with safe names; missing ones are skipped; API failures drop screenshots", async () => {
  await withReporter(async ({ reporter, out, tmp, errors }) => {
    const shot = path.join(tmp, "shot.png");
    const video = path.join(tmp, "video.webm");
    fs.writeFileSync(shot, "png");
    fs.writeFileSync(video, "webm");
    const ui: Attachment[] = [
      { name: "screenshot", contentType: "image/png", path: shot },
      { name: "video", contentType: "video/webm", path: video },
      { name: "trace", contentType: "application/zip", body: Buffer.from("zip") },
      { name: "error-context", contentType: "text/markdown", body: Buffer.from("# ctx") },
      { name: "empty", contentType: "text/plain" },
      { name: "gone", contentType: "image/jpeg", path: path.join(tmp, "missing.jpg") },
    ];
    await reporter.onTestEnd(testCase("u i/1", "ui fails"), result({ message: "Error: locator.click: Timeout\n  - waiting for getByText('x')", attachments: ui }));
    const api: Attachment[] = [{ name: "screenshot", contentType: "image/png", path: shot }, { name: "trace", contentType: "application/zip", body: Buffer.from("zip") }];
    await reporter.onTestEnd(testCase("a", "api fails"), result({ message: "POST /api/x failed: HTTP 500", attachments: api }));
    await reporter.onEnd({ status: "failed", duration: 1 } as FullResult);

    const payload = data(out);
    const uiAttachments = payload.tests.find((item) => item.id === "u i/1")!.attempts[0].attachments;
    assert.deepEqual(uiAttachments.map((item) => `${item.kind}:${item.src}`), [
      "screenshot:attachments/u-i-1-r0-0-screenshot.png",
      "video:attachments/u-i-1-r0-1-video.webm",
      "trace:attachments/u-i-1-r0-2-trace.zip",
      "other:attachments/u-i-1-r0-3-error-context.md",
    ], "safe file names; no data or unreadable files are skipped");
    for (const item of uiAttachments) assert.ok(fs.existsSync(path.join(out, item.src)), item.src);
    assert.ok(errors.some((line) => /could not copy attachment gone/.test(line)));
    const apiAttachments = payload.tests.find((item) => item.id === "a")!.attempts[0].attachments;
    assert.deepEqual(apiAttachments.map((item) => item.kind), ["trace"], "no screenshot for an API failure");
  });
});

test("the job summary goes to GITHUB_STEP_SUMMARY with the report link", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rca-summary-"));
  const summary = path.join(tmp, "summary.md");
  process.env.GITHUB_STEP_SUMMARY = summary;
  process.env.RCA_REPORT_URL = "https://example.test/report";
  try {
    await withReporter(async ({ reporter }) => {
      await reporter.onTestEnd(testCase("p", "passes"), result());
      await reporter.onEnd({ status: "passed", duration: 1 } as FullResult);
    });
    const text = fs.readFileSync(summary, "utf8");
    assert.match(text, /^## ✅ My RCA — e2e/);
    assert.match(text, /\[Open the full RCA report\]\(https:\/\/example\.test\/report\)/);
  } finally {
    delete process.env.GITHUB_STEP_SUMMARY;
    delete process.env.RCA_REPORT_URL;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a passing run prints 'no failure clusters'; a write failure is logged, not thrown", async () => {
  await withReporter(async ({ reporter, logs }) => {
    await reporter.onTestEnd(testCase("p", "passes"), result());
    await reporter.onEnd({ status: "passed", duration: 1 } as FullResult);
    assert.ok(logs.includes("RCA: 1 tests, no failure clusters."));
  });
  await withReporter(async ({ reporter, tmp, errors }) => {
    const blocked = new RcaReporter({ outputFolder: path.join(tmp, "file-not-folder") });
    fs.writeFileSync(path.join(tmp, "file-not-folder"), "x");
    await blocked.onEnd({ status: "passed", duration: 1 } as FullResult);
    assert.ok(errors.some((line) => /RCA reporter failed to write the report/.test(line)));
    void reporter;
  });
});

test("RCA_OUTPUT_FOLDER overrides the configured folder and never opens the report (heal validation runs)", async () => {
  await withReporter(async ({ reporter, tmp }) => {
    void reporter;
    const elsewhere = path.join(tmp, "validate", "run-1");
    process.env.RCA_OUTPUT_FOLDER = elsewhere;
    try {
      const overridden = new RcaReporter({ outputFolder: path.join(tmp, "configured"), open: "always" });
      assert.equal((overridden as unknown as { open: string }).open, "never");
      overridden.onBegin({ rootDir: tmp, projects: [] } as unknown as FullConfig, {} as never);
      await overridden.onTestEnd(testCase("x", "fails"), result({ status: "failed", message: "Error: boom" }));
      await overridden.onEnd({ status: "failed", duration: 1 } as FullResult);
      assert.ok(fs.existsSync(path.join(elsewhere, "data.json")), "written to the override");
      assert.equal(fs.existsSync(path.join(tmp, "configured")), false, "the configured folder is untouched");
      process.env.RCA_OUTPUT_FOLDER = "  ";
      assert.equal((new RcaReporter({ outputFolder: "x", open: "always" }) as unknown as { open: string; outputFolder: string }).outputFolder, "x", "blank: ignored");
    } finally {
      delete process.env.RCA_OUTPUT_FOLDER;
    }
  });
});

test("step timings, grouped issues, text payloads (redacted, truncated, missing files tolerated) and run history", async () => {
  await withReporter(async ({ reporter, out, tmp, errors }) => {
    process.env.GITHUB_RUN_NUMBER = "148";
    process.env.GITHUB_REF_NAME = "main";
    process.env.GITHUB_SHA = "8f3a91c0aa";
    try {
      const start = new Date("2026-01-01T00:00:00Z");
      const big = path.join(tmp, "response.json");
      fs.writeFileSync(big, JSON.stringify({ data: "x".repeat(10_000) }));
      const attachments: Attachment[] = [
        { name: "request", contentType: "application/json", body: Buffer.from('{"email":"a@b.c","password":"hunter2"}') },
        { name: "response", contentType: "application/json", path: big },
        { name: "error-context", contentType: "text/markdown", path: path.join(tmp, "gone.md") },
        { name: "screenshot", contentType: "image/png", body: Buffer.from("png") },
      ];
      await reporter.onTestEnd(testCase("api", "duplicate registration", { file: "tests/api/registration.api.test.ts" }), result({
        message: "Error: expect(received).toBe(expected)\n\nExpected: 400\nReceived: 500",
        startTime: start,
        steps: [
          { title: 'POST "/api/register"', category: "pw:api", duration: 40, startTime: new Date(start.getTime() + 10), steps: [] },
          { title: "expect.toBe", category: "expect", duration: 1, startTime: new Date(start.getTime() + 60), error: { message: "x" }, steps: [
            { title: "inner", category: "pw:api", duration: 1, startTime: new Date(start.getTime() + 61), steps: [] },
          ] },
        ],
        attachments,
      } as unknown as Partial<TestResult>));
      await reporter.onEnd({ status: "failed", duration: 1 } as FullResult);

      const payload = data(out);
      const attempt = payload.tests[0].attempts[0];
      assert.deepEqual(attempt.steps.map((item) => [item.title, item.offsetMs, item.depth, item.durationMs]), [
        ['POST "/api/register"', 10, 0, 40], ["expect.toBe", 60, 0, 1], ["inner", 61, 1, 1],
      ]);
      const texts = attempt.textAttachments ?? [];
      assert.deepEqual(texts.map((item) => [item.name, item.kind, item.truncated]), [["request", "request", false], ["response", "response", true]], "missing file skipped");
      assert.doesNotMatch(texts[0].text, /hunter2/, "secrets redacted");
      assert.ok(Buffer.byteLength(texts[1].text) <= 8 * 1024);
      assert.ok(!errors.some((line) => /failed to write the report/.test(line)), "a missing text attachment does not break the report");

      assert.deepEqual(payload.meta, { runId: "148", branch: "main", commit: "8f3a91c0aa" });
      assert.equal(payload.issues?.length, 1);
      assert.deepEqual(payload.issues![0].tags, ["API", "ASSERTION"]);
      assert.equal(payload.rawDiagnostics?.length, 2);
      assert.match(payload.issues![0].attachments?.requestPayload ?? "", /\[REDACTED\]/);

      const history = JSON.parse(fs.readFileSync(path.join(out, "history.json"), "utf8"));
      assert.equal(history.length, 1);
      assert.deepEqual([history[0].runId, history[0].statuses.api], ["148", "failed"]);
    } finally {
      delete process.env.GITHUB_RUN_NUMBER;
      delete process.env.GITHUB_REF_NAME;
      delete process.env.GITHUB_SHA;
    }
  });
});

test("history.json accumulates one entry per run; a `healed` annotation marks the test", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rca-history-"));
  const out = path.join(tmp, "rca-report");
  const log = console.log;
  const ci = process.env.CI;
  console.log = () => undefined;
  process.env.CI = "1";
  try {
    for (const run of ["1", "2"]) {
      process.env.RCA_RUN_ID = run;
      const reporter = new RcaReporter({ outputFolder: out });
      reporter.onBegin({ workers: 1, projects: [] } as unknown as FullConfig, {} as never);
      const healed = { ...testCase("h", "healed test", { outcome: "flaky" }), annotations: [{ type: "healed" }] } as unknown as TestCase;
      await reporter.onTestEnd(healed, result({ message: "Error: locator.click: Timeout 1ms exceeded.\n  - waiting for getByText('x')" }));
      await reporter.onTestEnd(healed, result({ retry: 1 }));
      await reporter.onEnd({ status: "passed", duration: 1 } as FullResult);
    }
    const history = JSON.parse(fs.readFileSync(path.join(out, "history.json"), "utf8"));
    assert.deepEqual(history.map((entry: { runId: string }) => entry.runId), ["1", "2"]);
    const payload = data(out);
    assert.equal(payload.tests[0].healed, true);
    assert.equal(payload.issues?.[0].status, "HEALED");
    assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /Run History &amp; Pass Rate Trend/, "the report shows the trend from the second run");
  } finally {
    console.log = log;
    delete process.env.RCA_RUN_ID;
    if (ci === undefined) delete process.env.CI;
    else process.env.CI = ci;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
