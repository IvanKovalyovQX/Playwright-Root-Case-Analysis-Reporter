import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { analyzeFailure, clusterFailures, computeSeverity, extractDiff, groupIssues, readCodeFrame } from "../src/analyze";
import { redact, truncate } from "../src/redact";
import type { AttemptSnapshot, StepSnapshot, TestSnapshot } from "../src/types";

const snapshot = (extra: Partial<TestSnapshot> = {}): TestSnapshot => ({
  id: "t", title: "t", titlePath: [], file: "tests/a.test.ts", project: "e2e", tags: [], expectedStatus: "passed",
  status: "failed", flaky: false, durationMs: 1, attempts: [], ...extra,
});

const attempt = (errorMessage: string, extra: Partial<AttemptSnapshot> = {}): AttemptSnapshot => ({
  retry: 0, status: "failed", durationMs: 1, startTime: "", errorMessage, steps: [], attachments: [], ...extra,
});

const classify = (message: string, extra: Partial<AttemptSnapshot> = {}) => analyzeFailure(snapshot(), attempt(message, extra));
const evidence = (cause: ReturnType<typeof classify>, label: string) => cause.evidence.find((item) => item.label === label)?.value;
const step = (title: string, error?: string, category?: string): StepSnapshot => ({ title, durationMs: 1, error, category });

test("each failure pattern gets its root cause category and layer", () => {
  const cases: Array<[string, string, string, Partial<AttemptSnapshot>?]> = [
    ["Error: expect(page).toHaveScreenshot(expected) failed: 120 pixels differ", "screenshot", "product"],
    ["Error: strict mode violation: getByRole('button', { name: 'Add' }) resolved to 3 elements", "strict-mode", "test"],
    ["Error: locator.click: Element is not attached to the DOM", "detached", "product"],
    ["Error: page.goto: net::ERR_NAME_NOT_RESOLVED at https://shop.test/", "network", "environment"],
    ["Error: page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://shop.test/", "network", "environment"],
    ['Error: page.goto: Timeout 30000ms exceeded.\nwaiting until "load"', "navigation", "environment"],
    ["Error: page.waitForResponse: Timeout 5000ms exceeded while waiting for response", "wait", "test"],
    ["Error: locator.click: <div class=\"overlay\"> intercepts pointer events", "visibility", "product"],
    ["Error: expect(locator).toBeVisible() failed\nReceived: hidden", "visibility", "product"],
    ["Error: locator.fill: element is not enabled", "interactivity", "product"],
    ["Error: locator.click: Target page, context or browser has been closed", "page-closed", "test"],
    ["Error: locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Log in' })", "locator", "test"],
    ['Error: expect(page).toHaveURL(expected) failed\nExpected: "/dashboard"\nReceived: "/login"', "navigation", "product"],
    ["Test timeout of 30000ms exceeded.", "test-timeout", "test"],
    ['Error: expect(received).toEqual(expected)\nExpected: "Welcome"\nReceived: "Hello"', "assertion", "product"],
    ["Error: worker process exited unexpectedly in beforeAll", "fixture", "test"],
    ["TypeError: Cannot read properties of undefined (reading 'click')", "runtime", "test"],
    ["Something nobody has seen before", "unknown", "test"],
  ];
  for (const [message, category, layer, extra] of cases) {
    const cause = classify(message, extra);
    assert.deepEqual([cause.category, cause.layer], [category, layer], message);
    assert.ok(cause.title && cause.summary && cause.nextSteps.length && cause.avoid.length, `complete explanation for ${category}`);
    assert.match(cause.signature, new RegExp(`^${category}\\|`));
  }
});

test("the locator rule reports the locator and the wait budget, not a timeout problem", () => {
  const cause = classify("Error: locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Log in' })");
  assert.equal(evidence(cause, "Locator"), "getByRole('button', { name: 'Log in' })");
  assert.equal(evidence(cause, "Wait budget"), "10000ms");
  assert.match(cause.summary, /was never in the DOM/);
  assert.match(cause.signature, /^locator\|getByRole\('button', \{ name: 'Log in' \}\)\|/);
});

test("strict mode reports how many elements matched; network errors name the host or TLS", () => {
  const strict = classify("Error: strict mode violation: getByRole('button', { name: 'Add' }) resolved to 3 elements");
  assert.equal(evidence(strict, "Matches"), "3");
  assert.match(strict.summary, /resolved to 3 elements/);
  assert.equal(classify("net::ERR_CERT_DATE_INVALID at https://shop.test/").title, "TLS / certificate error");
  assert.match(classify("Error: connect ECONNREFUSED 127.0.0.1:3000 https://localhost:3000/").summary, /could not reach https:\/\/localhost:3000/);
});

test("API failures are classified by HTTP status, with method, endpoint and typo hints", () => {
  const apiStep = (title: string) => ({ steps: [step("Before Hooks"), step(title, "failed")] });
  const notFound = classify("POST /api/ecom/auth/registr failed: HTTP 404 https://shop.test/api/ecom/auth/registr\n<pre>Cannot POST /api/ecom/auth/registr</pre>", apiStep("POST /api/ecom/auth/registr"));
  assert.deepEqual([notFound.category, notFound.layer], ["api", "test"]);
  assert.equal(notFound.title, "API route not found — likely path typo");
  assert.equal(evidence(notFound, "Likely intended path"), "register");
  assert.equal(evidence(notFound, "Method"), "POST");
  assert.equal(evidence(notFound, "API message"), "Cannot POST /api/ecom/auth/registr");
  assert.match(notFound.signature, /^api\|\/api\/ecom\/auth\/registr\|/, "clusters by endpoint");

  const plain404 = classify("GET /api/things failed: HTTP 404", apiStep("GET /api/things"));
  assert.equal(plain404.title, "API route not found (404)");

  const status = (code: number) => classify(`POST /api/ecom/auth/login failed: HTTP ${code}\n{"message":"Invalid payload"}`, apiStep("POST /api/ecom/auth/login"));
  assert.deepEqual([status(400).layer, status(400).title], ["data", "API rejected the payload (400)"]);
  assert.match(status(422).summary, /rejected the body: Invalid payload/);
  assert.equal(status(401).title, "API authentication failed (401)");
  assert.equal(status(403).title, "API authorization failed (403)");
  assert.equal(status(409).title, "API conflict — resource already exists (409)");
  assert.deepEqual([status(503).layer, status(503).title], ["product", "API server error (503)"]);
  assert.equal(status(302).title, "API request failed (HTTP 302)");
});

test("a failed assertion on a 2xx API response is a body assertion, and a UI matcher on JSON is called out", () => {
  const body = classify('Error: expect(received).toBe(expected)\nExpected: "Login Successfully"\nReceived: "Logged in"', {
    errorStack: "at ApiLogin.userLogin (apiPages/login.api.ts:20:5)",
    steps: [step("POST /api/ecom/auth/login", "failed")],
  });
  assert.equal(body.category, "api");
  assert.equal(body.title, "API response body did not match the assertion");
  assert.match(body.summary, /returned 2xx[\s\S]*Expected "Login Successfully", received "Logged in"/);

  const wrongMatcher = classify("Error: expect(received).toHaveText(expected)\ntoHaveText can be only used with Locator objects", {
    errorStack: "at Object.<anonymous> (tests/api/x.test.ts:5:3) apiPages/",
    steps: [step("GET /api/orders", "failed")],
  });
  assert.equal(wrongMatcher.title, "API body assertion used a UI matcher");
  assert.equal(evidence(wrongMatcher, "Matcher"), "toHaveText");

  const onlyExpected = classify("Error: expect(received).toEqual(expected)\nExpected: 200", { errorSnippet: "expectOk(response)", steps: [step("GET /api/x", "failed")] });
  assert.match(onlyExpected.summary, /The assertion expected 200/);
});

test("API detection: HTTP failure messages, expectOk/ok() on an API call; locator waits are never API", () => {
  assert.equal(classify("Error: POST /x failed: HTTP 500").category, "api");
  assert.equal(classify("expect(received).toBeTruthy()\nresponse.ok()", { steps: [step("GET /api/x"), step("expect.toBeTruthy", "failed")] }).category, "api");
  assert.equal(classify('Expect "toBeTruthy" createUser', { steps: [step("POST /api/ecom/auth/register")] }).category, "api");
  assert.equal(classify("Error: locator.click: Timeout\n  - waiting for getByText('x')", { errorStack: "apiPages/x.ts" }).category, "locator");
  const failedStep = classify("Error: something", { steps: [step("POST https://shop.test/api/x", "boom")] });
  assert.equal(failedStep.category, "api");
  assert.equal(evidence(failedStep, "Endpoint"), "https://shop.test/api/x");
});

test("context evidence: last passed step, failed step, error location, hooks", () => {
  const cause = analyzeFailure(snapshot({ file: "tests/web.test.ts" }), attempt("Test timeout of 30000ms exceeded.", {
    errorLocation: "pages/login.page.ts:12:5",
    steps: [step("open login"), step("fill email"), step("click login", "Test timeout")],
  }));
  assert.equal(evidence(cause, "Last passed step"), "fill email");
  assert.equal(evidence(cause, "Failed step"), "click login");
  assert.equal(evidence(cause, "Error location"), "pages/login.page.ts:12:5");
  assert.equal(evidence(cause, "Source"), "tests/web.test.ts");
  assert.match(cause.summary, /Last successful step: fill email/);

  const hook = classify("Error: boom", { steps: [step("user fixture", "boom", "fixture")] });
  assert.equal(hook.category, "fixture");
  assert.equal(evidence(hook, "Scope"), "hook / fixture");

  const long = classify("Test timeout of 1ms exceeded.", { steps: [step("x".repeat(200)), step("y", "e")] });
  assert.equal(evidence(long, "Last passed step")!.length, 140, "long step titles are shortened");
  assert.equal(classify("").symptom, "Playwright reported an error without a known pattern.");
});

test("failures with the same cause are clustered, counted and ordered by size", () => {
  const locator = (id: string, name: string) => {
    const t = snapshot({ id });
    t.rootCause = analyzeFailure(t, attempt(`Error: locator.click: Timeout 5000ms exceeded.\n  - waiting for getByRole('button', { name: '${name}' })`));
    return t;
  };
  const tests = [locator("a", "Log in"), locator("b", "Log in"), locator("c", "Buy"), snapshot({ id: "p", status: "passed" }), snapshot({ id: "n", status: "failed" })];
  const clusters = clusterFailures(tests);
  assert.deepEqual(clusters.map((cluster) => [cluster.count, cluster.testIds.join(",")]), [[2, "a,b"], [1, "c"]]);
  assert.equal(clusters[0].impact, 2 / 3);
  assert.equal(clusters[0].confidence, 94);
  assert.match(clusters[0].id, /^cluster-0-locator$/);
  assert.ok(clusters[0].evidence.length <= 8);
  assert.deepEqual(clusterFailures([]), []);
});

test("expected/received values come from Playwright's labelled lines, not from the matcher signature", () => {
  const cause = classify('Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "Welcome"\nReceived: "Hello"');
  assert.equal(evidence(cause, "Expected"), '"Welcome"');
  assert.equal(evidence(cause, "Received"), '"Hello"');
  assert.match(cause.summary, /^Expected "Welcome", received "Hello"\./);
  const text = classify('Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByRole(\'heading\')\nExpected string: "Your Orders"\nReceived string: "No Orders"');
  assert.equal(evidence(text, "Expected"), '"Your Orders"');
  assert.equal(evidence(text, "Received"), '"No Orders"');
  const none = classify("Error: expect(received).toBeTruthy()");
  assert.equal(evidence(none, "Expected"), undefined, "no labelled line, no guessed value");
});

const API_STATUS = "Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 400\nReceived: 500";
const apiStep = (): StepSnapshot => step('POST "/api/ecom/auth/register"', undefined, "pw:api");

test("paired ASSERTION + API diagnostics on the same test and line merge into one issue that keeps both hashes", () => {
  const failing = snapshot({ id: "reg", file: "tests/api/registration.api.test.ts", line: 200,
    attempts: [attempt(API_STATUS, { errorLocation: "tests/api/registration.api.test.ts:206:31", steps: [apiStep(), step("expect.toBe", "x")] })] });
  const first = groupIssues([failing], { readSource: false });
  assert.equal(first.issues.length, 1);
  const issue = first.issues[0];
  assert.deepEqual(issue.tags, ["API", "ASSERTION"]);
  assert.deepEqual(issue.diagnostics.map((item) => item.category).sort(), ["API", "ASSERTION"]);
  assert.equal(new Set(issue.diagnostics.map((item) => item.hash)).size, 2, "two distinct hashes");
  for (const item of issue.diagnostics) assert.match(item.hash, /^[0-9A-F]{12}$/);
  assert.equal(first.rawDiagnostics.length, 2, "flat raw diagnostics stay available");
  assert.deepEqual([issue.file, issue.line, issue.column], ["tests/api/registration.api.test.ts", 206, 31], "grouped by the failing line");
  assert.equal(issue.primaryCategory, "API");
  assert.equal(issue.severity, "HIGH", "a 5xx response is HIGH");
  assert.equal(issue.healable, false);
  assert.match(issue.healerGuardrailReason ?? "", /Backend \/ API/);
  assert.deepEqual(issue.diff, { expected: "400", actual: "500" });
  const again = groupIssues([failing], { readSource: false });
  assert.deepEqual(again.issues[0].diagnostics.map((item) => item.hash), issue.diagnostics.map((item) => item.hash), "hashes are deterministic");
  assert.equal(again.issues[0].groupId, issue.groupId);
});

test("SENSITIVE elevates severity to CRITICAL and forces healable: false", () => {
  const role = snapshot({ id: "role", attempts: [attempt('Error: expect(received).toBe(expected)\n\nExpected: "customer"\nReceived: "admin"')] });
  const tagged = snapshot({ id: "sec", tags: ["@security"], attempts: [attempt("Error: locator.click: Timeout 5000ms exceeded.\n  - waiting for getByRole('button', { name: 'Grant' })")] });
  const { issues } = groupIssues([role, tagged], { readSource: false });
  for (const issue of issues) {
    assert.ok(issue.tags.includes("SENSITIVE"), issue.testId);
    assert.equal(issue.severity, "CRITICAL", issue.testId);
    assert.equal(issue.healable, false, issue.testId);
    assert.match(issue.healerGuardrailReason ?? "", /Security-sensitive/);
  }
  assert.equal(computeSeverity(["SENSITIVE", "LOCATOR"]), "CRITICAL");
});

test("only pure locator drift is healable; known failures and passes are not issues; flaky tests are", () => {
  const drift = snapshot({ id: "drift", attempts: [attempt("Error: locator.click: Timeout 10000ms exceeded.\n  - waiting for getByRole('button', { name: 'Add' })")] });
  const flaky = snapshot({ id: "flaky", status: "passed", flaky: true, attempts: [attempt("Error: locator.click: Timeout 1ms exceeded.\n  - waiting for getByText('x')"), attempt("", { retry: 1, status: "passed" })] });
  const known = snapshot({ id: "known", expectedStatus: "failed", attempts: [attempt("Error: expected failure")] });
  const passed = snapshot({ id: "ok", status: "passed", attempts: [attempt("", { status: "passed" })] });
  const { issues } = groupIssues([drift, flaky, known, passed], { readSource: false });
  assert.deepEqual(issues.map((issue) => [issue.testId, issue.status, issue.healable, issue.severity]), [
    ["drift", "FAILED", true, "MEDIUM"],
    ["flaky", "FLAKY", true, "MEDIUM"],
  ]);
  assert.deepEqual(issues[0].tags, ["LOCATOR"]);
  assert.equal(issues[0].healerGuardrailReason, undefined);
});

test("retries failing on the same line merge; different lines are separate issues", () => {
  const sameLine = snapshot({ id: "s", attempts: [
    attempt(API_STATUS, { errorLocation: "tests/a.test.ts:9:1", steps: [apiStep()] }),
    attempt(API_STATUS, { retry: 1, errorLocation: "tests/a.test.ts:9:1", steps: [apiStep()] }),
  ] });
  const twoLines = snapshot({ id: "d", attempts: [
    attempt("Error: locator.click: Timeout 1ms exceeded.\n  - waiting for getByText('a')", { errorLocation: "tests/a.test.ts:3:1" }),
    attempt("Error: locator.click: Timeout 1ms exceeded.\n  - waiting for getByText('a')", { retry: 1, errorLocation: "tests/a.test.ts:4:1" }),
  ] });
  const { issues } = groupIssues([sameLine, twoLines], { readSource: false });
  assert.equal(issues.filter((issue) => issue.testId === "s").length, 1);
  assert.equal(issues.find((issue) => issue.testId === "s")!.diagnostics.length, 2, "identical diagnostics across retries keep one hash each");
  assert.equal(issues.filter((issue) => issue.testId === "d").length, 2);
});

test("expected / actual extraction: labels, multi-line values, toEqual diffs, HTTP and locator timeouts, ANSI", () => {
  assert.deepEqual(extractDiff("\u001b[31mExpected: 400\u001b[39m\nReceived: 500"), { expected: "400", actual: "500" });
  assert.deepEqual(extractDiff('Error: expect(received).toEqual(expected)\n\nExpected: {\n  "role": "customer"\n}\nReceived: {\n  "role": "admin"\n}\n\nCall log:'),
    { expected: '{\n  "role": "customer"\n}', actual: '{\n  "role": "admin"\n}' });
  assert.deepEqual(extractDiff('Error: expect(received).toEqual(expected)\n\n- Expected  - 1\n+ Received  + 1\n\n  Object {\n-   "role": "customer",\n+   "role": "admin",\n  }'),
    { expected: 'Object {\n  "role": "customer",\n}', actual: 'Object {\n  "role": "admin",\n}' });
  assert.deepEqual(extractDiff("POST /api/x failed: HTTP 500"), { expected: "2xx response", actual: "HTTP 500" });
  assert.deepEqual(extractDiff("Error: expected status 400 but got 500"), { expected: "400", actual: "500" });
  assert.deepEqual(extractDiff("Error: locator.click: Timeout 5000ms exceeded.", "getByText('x')"),
    { expected: "getByText('x') to be ready for locator.click within 5000ms", actual: "Timed out after 5000ms" });
  assert.equal(extractDiff("TypeError: boom"), undefined);
  assert.equal(extractDiff(undefined), undefined);
});

test("code frame: ±3 lines from the source file, never outside the root, with the Playwright snippet as fallback", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rca-frame-"));
  try {
    fs.writeFileSync(path.join(root, "a.test.ts"), Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n"));
    assert.deepEqual(readCodeFrame("a.test.ts", 6, { root }), { startLine: 3, failLine: 6, lines: ["line 3", "line 4", "line 5", "line 6", "line 7", "line 8", "line 9"] });
    assert.deepEqual(readCodeFrame("a.test.ts", 1, { root })?.lines, ["line 1", "line 2", "line 3", "line 4"], "clipped at the start");
    assert.equal(readCodeFrame("../outside.ts", 1, { root }), undefined, "no reads outside the root");
    assert.equal(readCodeFrame("missing.ts", 2, { root }), undefined, "missing file without snippet");
    const snippet = "  11 |   await page.goto('/');\n> 12 |   await page.click('#x');\n     |              ^\n  13 | });";
    assert.deepEqual(readCodeFrame("missing.ts", 12, { root, snippet }), { startLine: 11, failLine: 12, lines: ["  await page.goto('/');", "  await page.click('#x');", "});"] });
    assert.deepEqual(readCodeFrame("a.test.ts", 6, { root, snippet, readSource: false })?.failLine, 12, "post-processing mode uses the snippet only");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("redaction removes credentials from payloads; truncation stays within the byte budget", () => {
  const text = redact('{"email":"a@b.c","password":"hunter2","accessToken":"abc.def"}\nAuthorization: Bearer abcdefghijk\n?token=xyz123&page=2 Bearer zzzzzzzzzz');
  assert.doesNotMatch(text, /hunter2|abc\.def|abcdefghijk|xyz123|zzzzzzzzzz/);
  assert.match(text, /"email":"a@b\.c"/, "other fields are kept");
  assert.match(text, /page=2/);
  const cut = truncate("é".repeat(10), 7);
  assert.equal(cut.truncated, true);
  assert.equal(cut.text, "ééé", "never splits a multi-byte character");
  assert.deepEqual(truncate("short"), { text: "short", truncated: false });
});
