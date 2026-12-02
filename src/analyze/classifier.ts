import type {
  DiagnosticCategory,
  ApiCallSnapshot,
  AttemptSnapshot,
  ClusterSnapshot,
  Evidence,
  RootCause,
  StepSnapshot,
  TestSnapshot,
} from "../types";
import { normalizeSignature } from "./fingerprint";

type Context = {
  message: string;
  stack: string;
  snippet: string;
  haystack: string;
  firstLine: string;
  lastFailedStep?: string;
  lastSuccessfulStep?: string;
  lastApiCall?: ApiCallSnapshot;
  errorLocation?: string;
  file: string;
  inHook: boolean;
};

type Classification = Omit<RootCause, "signature">;

type Rule = {
  match: (ctx: Context) => boolean;
  classify: (ctx: Context) => Classification;
};

const LOCATOR_RE = /waiting for ((?:locator|getBy(?:Role|Text|Label|Placeholder|AltText|Title|TestId))\((?:[^()\n]|\([^()\n]*\))*\))|((?:locator|getBy(?:Role|Text|Label|Placeholder|AltText|Title|TestId))\((?:[^()\n]|\([^()\n]*\))*\))/i;
const TIMEOUT_RE = /timeout(?: of)?\s+(\d+)\s*ms/i;
// Playwright prints the values on labelled lines ("Expected: ...", "Expected string: ...", "Received value: ...").
// Anchored to the line start so `expect(received).toBe(expected)` in the first line is not mistaken for them.
const EXPECTED_RE = /^\s*Expected(?: [a-z]+)?:\s*(.+)$/im;
const RECEIVED_RE = /^\s*Received(?: [a-z]+)?:\s*(.+)$/im;
const HTTP_RE = /\b(https?:\/\/[^\s'"<>]+)\b/i;
const STATUS_RE = /\b(?:status(?: code)?|HTTP)[:\s]*([1-5]\d{2})\b/i;
const STRICT_COUNT_RE = /resolved to (\d+) elements/i;
const API_STEP_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD)\s+"?(\/[^"\s]+|https?:\/\/[^"\s]+)"?/i;
const JSON_MESSAGE_RE = /"(?:message|error|msg)"\s*:\s*"([^"]+)"/i;
const KNOWN_API_SEGMENTS: string[] = [
  "register",
  "login",
  "auth",
  "getorders",
  "getorder",
  "create-order",
  "add-to-cart",
  "product",
  "products",
];
function extract(re: RegExp, text: string): string | undefined {
  const match = text.match(re);
  return (match?.[1] ?? match?.[2])?.trim();
}
function add(evidence: Evidence[], label: string, value?: string): void {
  if (value)
    evidence.push({ label, value });
}
function shortTitle(title?: string): string | undefined {
  if (!title)
    return undefined;
  const first = title.split("\n")[0].trim();
  return first.length > 140 ? `${first.slice(0, 137)}...` : first;
}
function uniqueEvidence(items: Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.label}:${item.value}`;
    if (seen.has(key) || !item.value)
      return false;
    seen.add(key);
    return true;
  });
}
function firstLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}
function isLocatorWait(ctx: Context): boolean {
  return /waiting for (?:locator|getBy)|locator\.\w+:|Error: locator\./i.test(ctx.haystack);
}
function lastApiCallFromSteps(steps: StepSnapshot[]): ApiCallSnapshot | undefined {
  const failedAt = [...steps].map((step, index) => ({ step, index })).reverse().find((item) => item.step.error)?.index
    ?? steps.length - 1;
  for (let index = failedAt; index >= 0; index -= 1) {
    const match = steps[index].title.match(API_STEP_RE);
    if (match)
      return { method: match[1].toUpperCase(), path: match[2] };
  }
}
function pathSegment(path: string): string {
  return path.replace(/https?:\/\/[^/]+/i, "").split("/").filter(Boolean).pop() ?? path;
}
function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1)
    grid[i][0] = i;
  for (let j = 0; j < cols; j += 1)
    grid[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[a.length][b.length];
}
function likelyTypo(path: string): string | undefined {
  const segment = pathSegment(path).toLowerCase();
  let best: { name: string; distance: number } | undefined;
  for (const known of KNOWN_API_SEGMENTS) {
    const distance = levenshtein(segment, known);
    if (distance === 0)
      return undefined;
    if (distance <= 2 && (!best || distance < best.distance))
      best = { name: known, distance };
  }
  return best?.name;
}
function locatorOf(ctx: Context): string | undefined {
  return extract(LOCATOR_RE, ctx.haystack);
}
function waitBudget(ctx: Context): string | undefined {
  const ms = extract(TIMEOUT_RE, ctx.haystack);
  return ms ? `${ms}ms` : undefined;
}
function baseEvidence(ctx: Context): Evidence[] {
  const evidence: Evidence[] = [];
  add(evidence, "Locator", locatorOf(ctx));
  add(evidence, "Wait budget", waitBudget(ctx));
  add(evidence, "Last passed step", shortTitle(ctx.lastSuccessfulStep));
  add(evidence, "Failed step", shortTitle(ctx.lastFailedStep));
  add(evidence, "Error location", ctx.errorLocation);
  add(evidence, "Source", ctx.file);
  if (ctx.inHook)
    add(evidence, "Scope", "hook / fixture");
  return evidence;
}
function isApiSource(text: string): boolean {
  return /apiPages[/\\]|[/\\]api[/\\]|api-client|ApiComponent|expectOk/i.test(text);
}
function isHttpFailureMessage(ctx: Context): boolean {
  return /\bfailed: HTTP [1-5]\d{2}\b/i.test(ctx.message);
}
function isApiBodyAssertion(ctx: Context): boolean {
  if (isHttpFailureMessage(ctx))
    return false;
  return /toHaveText|toHaveProperty|toMatchObject|toStrictEqual|toEqual|toContain|toHaveLength|toMatch\(|toBe\(|toBeTruthy|toBeFalsy|toBeDefined|toBeUndefined/i.test(ctx.haystack);
}
function isApiFailure(ctx: Context): boolean {
  if (isLocatorWait(ctx))
    return false;
  if (isApiSource(ctx.stack) || isApiSource(ctx.snippet))
    return true;
  if (isHttpFailureMessage(ctx))
    return true;
  if (/\.ok\(\)/.test(ctx.haystack) && ctx.lastApiCall)
    return true;
  if (ctx.lastFailedStep && API_STEP_RE.test(ctx.lastFailedStep))
    return true;
  return Boolean(ctx.lastApiCall &&
    /Expect "toBeTruthy"|expect\(received\)\.toBeTruthy/i.test(ctx.haystack) &&
    /createUser|userLogin|apiContext|APIRequest|apiPages|expectOk/i.test(ctx.haystack));
}
function apiEvidence(ctx: Context): Evidence[] {
  const evidence = baseEvidence(ctx);
  add(evidence, "Method", ctx.lastApiCall?.method);
  add(evidence, "Endpoint", ctx.lastApiCall?.path);
  add(evidence, "Status", extract(STATUS_RE, ctx.haystack));
  add(evidence, "URL", extract(HTTP_RE, ctx.haystack));
  add(evidence, "API message", extract(JSON_MESSAGE_RE, ctx.haystack) ?? extract(/<pre>([^<]+)<\/pre>/i, ctx.haystack));
  add(evidence, "Likely intended path", ctx.lastApiCall ? likelyTypo(ctx.lastApiCall.path) : undefined);
  add(evidence, "Expected", extract(EXPECTED_RE, ctx.haystack));
  add(evidence, "Received", extract(RECEIVED_RE, ctx.haystack));
  add(evidence, "Matcher", extract(/expect\(received\)\.(to[A-Za-z]+)/i, ctx.haystack) ??
    extract(/\.(toHaveText|toHaveProperty|toMatchObject|toStrictEqual|toEqual|toContain|toHaveLength|toBe)\(/, ctx.haystack) ??
    (/toHaveText can be only used/i.test(ctx.haystack) ? "toHaveText" : undefined));
  return uniqueEvidence(evidence);
}
function apiStatus(ctx: Context): number | undefined {
  const raw = extract(STATUS_RE, ctx.haystack);
  return raw ? Number(raw) : undefined;
}
function classifyApiBody(ctx: Context, evidence: Evidence[], call: string): Classification {
  const matcher = evidence.find((item) => item.label === "Matcher")?.value ?? "expect";
  const expected = evidence.find((item) => item.label === "Expected")?.value;
  const received = evidence.find((item) => item.label === "Received")?.value;
  const wrongMatcher = /toHaveText|toBeVisible|toHaveCount|toHaveURL|toHaveAttribute/i.test(ctx.haystack);
  const summaryParts = [
    `${call} returned 2xx (status check passed). The failure is an assertion on the response body.`,
  ];
  if (wrongMatcher) {
    summaryParts.push(`${matcher} is a UI/locator matcher. Assert JSON fields (for example expect(body.message).toBe("Login Successfully") or expect(body).toMatchObject({...})).`);
  }
  if (expected && received) {
    summaryParts.push(`Expected ${expected}, received ${received}.`);
  }
  else if (expected) {
    summaryParts.push(`The assertion expected ${expected}.`);
  }
  return {
    category: "api",
    layer: "test",
    title: wrongMatcher
      ? "API body assertion used a UI matcher"
      : "API response body did not match the assertion",
    symptom: `${call} succeeded at HTTP level; ${matcher} failed on the payload.`,
    summary: summaryParts.join(" "),
    confidence: wrongMatcher ? 95 : 92,
    evidence,
    nextSteps: wrongMatcher
      ? [
        "Keep expectOk for status, then assert JSON keys (message, token, userId).",
        "Do not use toHaveText/toBeVisible on API response objects.",
      ]
      : [
        "Print or attach response.json() and compare expected vs received fields.",
        "If the product payload is correct, update the oracle; if not, file it as a contract bug.",
      ],
    avoid: [
      "Do not treat this as a non-2xx failure — the request already succeeded.",
      "Do not change locators or timeouts; this is an API payload assertion.",
    ],
  };
}
function classifyApi(ctx: Context): Classification {
  const evidence = apiEvidence(ctx);
  const status = apiStatus(ctx);
  const endpoint = ctx.lastApiCall?.path ?? "the API";
  const method = ctx.lastApiCall?.method ?? "Request";
  const typo = evidence.find((item) => item.label === "Likely intended path")?.value;
  const apiMessage = evidence.find((item) => item.label === "API message")?.value;
  const call = `${method} ${endpoint}`;
  if (isApiBodyAssertion(ctx) && (!status || status < 400)) {
    return classifyApiBody(ctx, evidence, call);
  }
  const symptom = status
    ? `${call} completed with HTTP ${status}.`
    : `${call} did not return an OK response.`;
  if (status === 404) {
    return {
      category: "api",
      layer: "test",
      title: typo ? "API route not found — likely path typo" : "API route not found (404)",
      symptom,
      summary: typo
        ? `${call} hit a missing route. "${pathSegment(endpoint)}" is one/two edits from "${typo}".`
        : `${call} returned 404. The server has no handler for this method and path.`,
      confidence: 96,
      evidence,
      nextSteps: [
        typo
          ? `Change the path to use "${typo}" and re-run this test alone.`
          : "Diff the path against the API spec or a passing request in the same suite.",
        "Treat HTML 404 bodies (`Cannot POST ...`) as routing mistakes, not UI failures.",
      ],
      avoid: [
        "Do not increase timeouts or add waits — the server already answered.",
        "Do not debug locators; this failure never reached the page.",
      ],
    };
  }
  if (status === 400 || status === 422) {
    return {
      category: "api",
      layer: "data",
      title: `API rejected the payload (${status})`,
      symptom,
      summary: apiMessage
        ? `${call} rejected the body: ${apiMessage}.`
        : `${call} returned ${status}. The contract (fields, types, or validation) did not match.`,
      confidence: 94,
      evidence,
      nextSteps: [
        "Read the response body for the invalid field.",
        "Compare payload with a known-good request in the same environment.",
      ],
      avoid: ["Do not retry blindly; 400/422 are deterministic contract failures."],
    };
  }
  if (status === 401 || status === 403) {
    return {
      category: "api",
      layer: "test",
      title: status === 401 ? "API authentication failed (401)" : "API authorization failed (403)",
      symptom,
      summary: `${call} was refused. Credentials, token, or role were missing or rejected.`,
      confidence: 93,
      evidence,
      nextSteps: [
        "Confirm user creation succeeded before login.",
        "Inspect token injection, cookie domain, and Authorization headers.",
      ],
      avoid: ["Do not treat this as a locator or timeout issue."],
    };
  }
  if (status === 409) {
    return {
      category: "api",
      layer: "data",
      title: "API conflict — resource already exists (409)",
      symptom,
      summary: `${call} conflicted with an existing record (duplicate email, order, or id).`,
      confidence: 92,
      evidence,
      nextSteps: [
        "Generate a unique email/id per run.",
        "If the fixture already registered the user, log in instead of registering again.",
      ],
      avoid: ["Do not ignore 409 and continue; later steps will use the wrong account."],
    };
  }
  if (status && status >= 500) {
    return {
      category: "api",
      layer: "product",
      title: `API server error (${status})`,
      symptom,
      summary: `${call} failed on the server. The client request was delivered.`,
      confidence: 90,
      evidence,
      nextSteps: [
        "Capture correlation id / timestamp and check backend logs.",
        "Replay the same payload outside the test to see if the environment is down.",
      ],
      avoid: ["Do not rewrite selectors; this is not a UI failure."],
    };
  }
  if (isApiBodyAssertion(ctx)) {
    return classifyApiBody(ctx, evidence, call);
  }
  return {
    category: "api",
    layer: "product",
    title: status ? `API request failed (HTTP ${status})` : "API request did not succeed",
    symptom,
    summary: status
      ? `${call} returned HTTP ${status}. Use the status and response body as the source of truth.`
      : `${call} failed before a status could be recorded. Inspect the API helper and network log.`,
    confidence: 88,
    evidence,
    nextSteps: [
      "Classify by status: 404 path, 4xx contract, 5xx server.",
      "Keep expectOk so future failures still include status and body.",
    ],
    avoid: ["Do not collapse a status failure into a locator or timeout issue."],
  };
}
const rules: Rule[] = [
  {
    match: (ctx) => /toHaveScreenshot|toMatchSnapshot|screenshot comparison/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "screenshot",
      layer: "product",
      title: "Visual snapshot mismatch",
      symptom: "A screenshot or snapshot assertion failed.",
      summary: "Pixels differed from the checked-in baseline. Decide if the UI change is intended before updating the snapshot.",
      confidence: 95,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Compare expected vs actual vs diff in the Playwright HTML report.",
        "Update the snapshot only after a product owner confirms the change.",
      ],
      avoid: ["Do not update snapshots to silence a real regression."],
    }),
  },
  {
    match: (ctx) => /strict mode violation|resolved to \d+ elements/i.test(ctx.haystack),
    classify: (ctx) => {
      const count = extract(STRICT_COUNT_RE, ctx.haystack);
      const locator = locatorOf(ctx);
      const evidence = baseEvidence(ctx);
      add(evidence, "Matches", count);
      return {
        category: "strict-mode",
        layer: "test",
        title: "Locator is not unique",
        symptom: "Playwright refused the action because the locator matched more than one node.",
        summary: locator
          ? `${locator} resolved to ${count ?? "multiple"} elements. Strict mode blocked the action.`
          : `The locator resolved to ${count ?? "multiple"} elements.`,
        confidence: 97,
        evidence,
        nextSteps: [
          "Scope with getByRole + name, getByTestId, or filter({ hasText }).",
          "Check the page for duplicate controls that should not exist.",
        ],
        avoid: ["Do not use nth(0) unless product order is a requirement."],
      };
    },
  },
  {
    match: (ctx) => /Element is not attached to the DOM|Frame was detached|Execution context was destroyed/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "detached",
      layer: "product",
      title: "Element or frame was detached",
      symptom: "The node went stale while Playwright was using it.",
      summary: "The page re-rendered or navigated. Re-query the locator after the UI settles instead of reusing a handle.",
      confidence: 93,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Wait for the post-navigation/post-rerender locator, not the old handle.",
        "If this is an iframe, wait for the frame to attach again.",
      ],
      avoid: ["Do not store ElementHandle across navigations."],
    }),
  },
  {
    match: (ctx) => /net::ERR_|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|ERR_CERT|ERR_SSL|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket hang up/i.test(ctx.haystack),
    classify: (ctx) => {
      const evidence = baseEvidence(ctx);
      add(evidence, "URL", extract(HTTP_RE, ctx.haystack));
      const ssl = /ERR_CERT|ERR_SSL|certificate/i.test(ctx.haystack);
      return {
        category: "network",
        layer: "environment",
        title: ssl ? "TLS / certificate error" : "Network or host unreachable",
        symptom: "The browser or API client never completed the connection.",
        summary: ssl
          ? "HTTPS failed certificate validation. This is environment config, not a locator bug."
          : `The client could not reach ${extract(HTTP_RE, ctx.haystack) ?? "the host"}. App, DNS, proxy, or baseURL is wrong.`,
        confidence: 94,
        evidence,
        nextSteps: [
          "Verify baseURL and that the environment is up.",
          ssl ? "Fix the certificate or set ignoreHTTPSErrors only for known lab hosts." : "Check VPN, proxy, and DNS.",
        ],
        avoid: ["Do not raise test timeout to hide a dead host."],
      };
    },
  },
  {
    match: (ctx) => isApiFailure(ctx),
    classify: classifyApi,
  },
  {
    match: (ctx) => /page\.goto:|waiting until "load"|waiting until "networkidle"|navigation timeout/i.test(ctx.haystack)
      && !isLocatorWait(ctx),
    classify: (ctx) => ({
      category: "navigation",
      layer: "environment",
      title: "Page navigation did not finish",
      symptom: "goto/reload waited until the navigation budget expired.",
      summary: "The document never reached the expected load state. Check URL, redirects, and whether the app hangs on networkidle.",
      confidence: 90,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Log page.url() after failure.",
        "Prefer waitUntil: 'domcontentloaded' plus a UI assertion over networkidle.",
      ],
      avoid: ["Do not use networkidle on pages with open sockets or polling."],
    }),
  },
  {
    match: (ctx) => /waiting for (response|request|event|function)|waitForResponse|waitForRequest|waitForLoadState/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "wait",
      layer: "test",
      title: "Waited for an event that never happened",
      symptom: "A waitFor* call exhausted its timeout.",
      summary: "The expected request, response, or load state never occurred. The wait predicate is wrong or the app never fired that event.",
      confidence: 90,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Confirm the URL/method predicate matches the real network call.",
        "Start waitForResponse before the action that triggers it.",
      ],
      avoid: ["Do not add a second sleep after a failed waitForResponse."],
    }),
  },
  {
    match: (ctx) => /intercepts pointer events|covered by another element|outside of the viewport/i.test(ctx.haystack),
    classify: (ctx) => {
      const locator = locatorOf(ctx);
      return {
        category: "visibility",
        layer: "product",
        title: "Click was intercepted or off-screen",
        symptom: "Playwright found the locator but could not click it.",
        summary: locator
          ? `${locator} was covered, obscured, or outside the viewport.`
          : "Another node intercepts pointer events, or the target is off-screen.",
        confidence: 92,
        evidence: baseEvidence(ctx),
        nextSteps: [
          "Dismiss overlays, cookie banners, or sticky headers.",
          "Scroll the target into view or open the section that contains it.",
        ],
        avoid: ["Do not force-click unless you have proven the overlay is not a product bug."],
      };
    },
  },
  {
    match: (ctx) => /not visible|toBeVisible\(\) failed|Received: hidden|opacity:\s*0/i.test(ctx.haystack),
    classify: (ctx) => {
      const locator = locatorOf(ctx);
      return {
        category: "visibility",
        layer: "product",
        title: "Element is present but not visible",
        symptom: "Visibility assertion or action failed.",
        summary: locator
          ? `${locator} is in the DOM but hidden.`
          : "The target is attached and hidden (CSS, overlay, or off-screen).",
        confidence: 91,
        evidence: baseEvidence(ctx),
        nextSteps: [
          "Assert the state that should reveal it (tab, accordion, auth).",
          "Check CSS/display and whether a dialog is in front.",
        ],
        avoid: ["Do not wait for timeout hoping it becomes visible."],
      };
    },
  },
  {
    match: (ctx) => /not enabled|not editable|toBeEnabled|toBeEditable|disabled|readonly/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "interactivity",
      layer: "product",
      title: "Element is disabled or not editable",
      symptom: "Playwright resolved the locator but could not type or click.",
      summary: "The control is disabled, readonly, or waiting on validation/data.",
      confidence: 90,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Wait for the enabling condition (loaded data, valid form, permissions).",
        "Confirm this state is not expected for the scenario.",
      ],
      avoid: ["Do not remove disabled with JS in the test."],
    }),
  },
  {
    match: (ctx) => /Target page, context or browser has been closed|Browser closed|Page closed/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "page-closed",
      layer: "test",
      title: "Page or browser closed during the test",
      symptom: "An action ran against a closed page, context, or browser.",
      summary: "Setup/teardown closed the page too early, or the browser crashed.",
      confidence: 93,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Find the first close/crash in the step log.",
        "Keep the fixture from disposing the page before later steps.",
      ],
      avoid: ["Do not catch TargetClosedError and continue."],
    }),
  },
  {
    match: (ctx) => isLocatorWait(ctx) || /element\(s\) not found/i.test(ctx.haystack),
    classify: (ctx) => {
      const locator = locatorOf(ctx);
      const budget = waitBudget(ctx);
      return {
        category: "locator",
        layer: "test",
        title: "Locator did not match the page",
        symptom: budget
          ? `Playwright waited ${budget} for a locator, then failed.`
          : "A locator action never resolved.",
        summary: locator
          ? `${locator} was never in the DOM. The timeout is the wait budget, not the cause.`
          : "The locator never matched. Wrong selector, wrong page, or the UI never rendered.",
        confidence: 94,
        evidence: uniqueEvidence(baseEvidence(ctx)),
        nextSteps: [
          "Open the page at the failed step and inspect accessible name/role.",
          "Confirm navigation landed on the expected URL before this action.",
          "Prefer getByRole / getByTestId over brittle CSS.",
        ],
        avoid: [
          "Do not increase the test timeout — the element was absent for the whole wait.",
          "Do not add waitForTimeout; assert a specific UI state instead.",
        ],
      };
    },
  },
  {
    match: (ctx) => /toHaveURL|toHaveTitle/i.test(ctx.haystack),
    classify: (ctx) => {
      const evidence = baseEvidence(ctx);
      add(evidence, "Expected", extract(EXPECTED_RE, ctx.haystack));
      add(evidence, "Received", extract(RECEIVED_RE, ctx.haystack));
      return {
        category: "navigation",
        layer: "product",
        title: "Landed on the wrong URL or title",
        symptom: "A URL/title assertion failed.",
        summary: "Navigation happened, but not to the expected place (redirect, auth bounce, or wrong click).",
        confidence: 90,
        evidence,
        nextSteps: [
          "Compare expected vs received URL.",
          "Check auth redirects and whether the previous click hit the right control.",
        ],
        avoid: ["Do not wait extra time if the URL already settled on the wrong page."],
      };
    },
  },
  {
    match: (ctx) => /Test timeout of \d+ms exceeded/i.test(ctx.haystack) && !isLocatorWait(ctx),
    classify: (ctx) => ({
      category: "test-timeout",
      layer: "test",
      title: "Test exceeded its timeout",
      symptom: `The test body did not finish within ${waitBudget(ctx) ?? "the configured timeout"}.`,
      summary: ctx.lastSuccessfulStep
        ? `Last successful step: ${shortTitle(ctx.lastSuccessfulStep)}. The hang is in the following action or wait.`
        : "The test never completed. Look for a missing await or an unbounded wait.",
      confidence: 86,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Inspect the last passed step and the next action.",
        "Replace sleeps with assertions on the condition you actually need.",
      ],
      avoid: ["Do not raise timeout until a hang or missing await is ruled out."],
    }),
  },
  {
    match: (ctx) => /expect\(|toBeTruthy|toEqual|toContain|toHaveText|toHaveCount|toHaveValue/i.test(ctx.haystack),
    classify: (ctx) => {
      const evidence = baseEvidence(ctx);
      add(evidence, "Expected", extract(EXPECTED_RE, ctx.haystack));
      add(evidence, "Received", extract(RECEIVED_RE, ctx.haystack));
      const expected = extract(EXPECTED_RE, ctx.haystack);
      const received = extract(RECEIVED_RE, ctx.haystack);
      return {
        category: "assertion",
        layer: "product",
        title: "Assertion did not match observed value",
        symptom: "An expect() compared two values and they differed.",
        summary: expected && received
          ? `Expected ${expected}, received ${received}. Decide whether product or test oracle is wrong.`
          : "The assertion oracle did not match the application output.",
        confidence: 87,
        evidence,
        nextSteps: [
          "If the received value is correct product behavior, update the test.",
          "If not, file it as a product bug with expected vs received.",
        ],
        avoid: ["Do not wrap the assertion in a retry without understanding the drift."],
      };
    },
  },
  {
    match: (ctx) => ctx.inHook ||
      /worker process|beforeEach|afterEach|beforeAll|afterAll/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "fixture",
      layer: "test",
      title: "Failure in setup or teardown",
      symptom: "A hook or fixture failed, so the test body never had a valid world.",
      summary: "Fix the fixture path (auth, user creation, storage) before looking at the test steps.",
      confidence: 84,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Run the fixture in isolation (register + login).",
        "Check shared test data the fixture mutates.",
      ],
      avoid: ["Do not debug the test body until the hook is green."],
    }),
  },
  {
    match: (ctx) => /TypeError|ReferenceError|SyntaxError|Cannot read propert|is not a function|is not defined/i.test(ctx.haystack),
    classify: (ctx) => ({
      category: "runtime",
      layer: "test",
      title: "Test code threw a runtime error",
      symptom: "JavaScript in the test or page object threw.",
      summary: "Null/undefined access or a missing import stopped the test before Playwright finished the action.",
      confidence: 88,
      evidence: baseEvidence(ctx),
      nextSteps: [
        "Open the first stack frame in the page object.",
        "Guard optional UI or wait for the node before reading text.",
      ],
      avoid: ["Do not catch the error and continue the scenario."],
    }),
  },
];
function buildContext(test: TestSnapshot, attempt: AttemptSnapshot): Context {
  const message = attempt.errorMessage ?? "";
  const stack = attempt.errorStack ?? "";
  const snippet = attempt.errorSnippet ?? "";
  const stdout = attempt.stdout ?? "";
  const stderr = attempt.stderr ?? "";
  const failed = [...attempt.steps].reverse().find((step) => step.error);
  const failedIndex = failed ? attempt.steps.lastIndexOf(failed) : -1;
  const lastSuccessfulStep = failedIndex > 0
    ? [...attempt.steps.slice(0, failedIndex)].reverse().find((step) => !step.error)?.title
    : undefined;
  const lastApiCall = lastApiCallFromSteps(attempt.steps);
  const stepErrors = attempt.steps
    .filter((step) => step.error)
    .map((step) => `${step.title}\n${step.error}`)
    .join("\n");
  const inHook = failed?.category === "hook" || failed?.category === "fixture";
  return {
    message,
    stack,
    snippet,
    haystack: [message, stack, snippet, stdout, stderr, stepErrors, failed?.title ?? "", lastApiCall ? `${lastApiCall.method} ${lastApiCall.path}` : ""].join("\n"),
    firstLine: firstLine(message),
    lastFailedStep: failed?.title,
    lastSuccessfulStep,
    lastApiCall,
    errorLocation: attempt.errorLocation,
    file: test.file,
    inHook: Boolean(inHook),
  };
}
export function analyzeFailure(test: TestSnapshot, attempt: AttemptSnapshot): RootCause {
  const ctx = buildContext(test, attempt);
  const matched = rules.find((rule) => rule.match(ctx));
  const classified: Classification = matched?.classify(ctx) ?? {
    category: "unknown",
    layer: "test",
    title: "Unclassified failure",
    symptom: ctx.firstLine || "Playwright reported an error without a known pattern.",
    summary: "No heuristic matched. Use the stack, last passed step, and error location.",
    confidence: 35,
    evidence: uniqueEvidence(baseEvidence(ctx)),
    nextSteps: [
      "Read the first stack frame in the page object or test.",
      "Add a more specific assertion so the next failure classifies cleanly.",
    ],
    avoid: ["Do not guess a timeout fix without reading the error."],
  };
  const key = classified.evidence.find((item) => item.label === "Endpoint")?.value
    ?? classified.evidence.find((item) => item.label === "Locator")?.value
    ?? "";
  return {
    ...classified,
    evidence: uniqueEvidence(classified.evidence),
    signature: `${classified.category}|${key}|${normalizeSignature(classified.title)}`,
  };
}
export function clusterFailures(tests: TestSnapshot[]): ClusterSnapshot[] {
  const failed = tests.filter((test) => test.rootCause && (test.status === "failed" || test.status === "timedOut"));
  const groups = new Map<string, TestSnapshot[]>();
  for (const test of failed) {
    const list = groups.get(test.rootCause!.signature) ?? [];
    list.push(test);
    groups.set(test.rootCause!.signature, list);
  }
  const clusters: ClusterSnapshot[] = [];
  for (const members of groups.values()) {
    const sample = members[0].rootCause!;
    const evidenceMap = new Map<string, Evidence>();
    for (const member of members) {
      for (const item of member.rootCause?.evidence ?? []) {
        evidenceMap.set(`${item.label}:${item.value}`, item);
      }
    }
    clusters.push({
      id: `cluster-${clusters.length}-${sample.category}`,
      category: sample.category,
      layer: sample.layer,
      title: sample.title,
      symptom: sample.symptom,
      summary: sample.summary,
      confidence: Math.round(members.reduce((sum, member) => sum + (member.rootCause?.confidence ?? 0), 0) / members.length),
      count: members.length,
      impact: failed.length ? members.length / failed.length : 0,
      nextSteps: sample.nextSteps,
      avoid: sample.avoid,
      evidence: [...evidenceMap.values()].slice(0, 8),
      testIds: members.map((member) => member.id),
    });
  }
  return clusters.sort((a, b) => b.count - a.count || b.confidence - a.confidence);
}

/** One diagnostic rule that applies to a failed attempt. */
export type DiagnosticFinding = { category: DiagnosticCategory; summary: string };

export type AttemptDiagnosis = {
  findings: DiagnosticFinding[];
  /** Security-relevant: auth/role checks, 401/403, or a test tagged as security/sensitive. */
  sensitive: boolean;
  httpStatus?: number;
};

const LOCATOR_FAMILY = new Set(["locator", "strict-mode", "visibility", "interactivity", "detached"]);
const SENSITIVE_TEXT_RE = /\b(security|sensitive|privilege|escalation|permissions?|rbac|roles?)\b/i;
const SENSITIVE_VALUE_RE = /\b(admin|superuser|root|role|permission|privilege)\b/i;
const NOT_FOUND_RE = /element\(s\) not found/i;

/**
 * Every diagnostic that applies to one failed attempt. A single failure can match several:
 * `expect(response.status()).toBe(400)` on an API call is both an ASSERTION and an API diagnostic.
 */
export function diagnoseAttempt(test: TestSnapshot, attempt: AttemptSnapshot, cause: RootCause): AttemptDiagnosis {
  const ctx = buildContext(test, attempt);
  const category = cause.category;
  const expected = extract(EXPECTED_RE, ctx.message);
  const received = extract(RECEIVED_RE, ctx.message);
  // `expect(response.status()).toBe(400)` after an API call: both values are HTTP status codes.
  const statusPair = Boolean(ctx.lastApiCall || /\.status\(\)/.test(ctx.snippet))
    && [expected, received].every((value) => value !== undefined && /^[1-5]\d{2}$/.test(value));
  const httpStatus = statusPair ? Number(received) : apiStatus(ctx);
  const findings: DiagnosticFinding[] = [];
  const push = (item: DiagnosticFinding) => {
    if (!findings.some((existing) => existing.category === item.category)) findings.push(item);
  };

  const isAssertion = category === "assertion" || category === "screenshot"
    || (/\bexpect\(/.test(ctx.message) && !(received && NOT_FOUND_RE.test(received)) && category !== "test-timeout");
  if (isAssertion) {
    push({
      category: "ASSERTION",
      summary: expected !== undefined && received !== undefined
        ? `The check expected ${expected} but got ${received}`
        : cause.symptom || cause.title,
    });
  }
  const call = ctx.lastApiCall ? `${ctx.lastApiCall.method} ${ctx.lastApiCall.path}` : undefined;
  if (category === "api" || statusPair || isApiFailure(ctx) || (category === "auth" && call)) {
    push({
      category: "API",
      summary: [call ?? "API call", httpStatus ? `returned HTTP ${httpStatus}` : "failed"].join(" ") + (cause.category === "api" ? `: ${cause.summary}` : ""),
    });
  }
  if (LOCATOR_FAMILY.has(category)) {
    const locator = locatorOf(ctx);
    push({ category: "LOCATOR", summary: locator ? `${locator}: ${cause.title}` : cause.title });
  }
  if (category === "test-timeout" || category === "wait" || (category === "navigation" && TIMEOUT_RE.test(ctx.message))) {
    push({ category: "TIMEOUT", summary: cause.symptom || cause.title });
  }
  if (category === "network") push({ category: "NETWORK", summary: cause.summary || cause.title });
  if (!findings.length) push({ category: "OTHER", summary: cause.title });

  const sensitive = category === "auth"
    || httpStatus === 401 || httpStatus === 403
    || SENSITIVE_TEXT_RE.test(test.title)
    || test.tags.some((tag) => SENSITIVE_TEXT_RE.test(tag))
    || [expected, received].some((value) => value !== undefined && SENSITIVE_VALUE_RE.test(value));
  return { findings, sensitive, httpStatus };
}
