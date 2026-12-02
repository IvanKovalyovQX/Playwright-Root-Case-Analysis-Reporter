export type OpenMode = "always" | "never" | "on-failure";

export type RcaReporterOptions = {
  outputFolder?: string;
  open?: OpenMode;
  title?: string;
};

export type TestStatus = "passed" | "failed" | "timedOut" | "skipped" | "interrupted";

export type FailureLayer = "product" | "test" | "environment" | "data";

export type FailureCategory =
  | "locator"
  | "strict-mode"
  | "visibility"
  | "interactivity"
  | "detached"
  | "assertion"
  | "screenshot"
  | "navigation"
  | "wait"
  | "test-timeout"
  | "network"
  | "api"
  | "auth"
  | "page-closed"
  | "fixture"
  | "runtime"
  | "unknown";

export type Evidence = {
  label: string;
  value: string;
};

export type RootCause = {
  category: FailureCategory;
  layer: FailureLayer;
  title: string;
  symptom: string;
  summary: string;
  confidence: number;
  evidence: Evidence[];
  nextSteps: string[];
  avoid: string[];
  signature: string;
};

export type StepSnapshot = {
  title: string;
  category?: string;
  durationMs: number;
  error?: string;
  /** Start of the step relative to the start of the attempt (for the step waterfall). */
  offsetMs?: number;
  /** Nesting depth: 0 for top-level steps. */
  depth?: number;
};

export type ApiCallSnapshot = {
  method: string;
  path: string;
};

export type AttachmentKind = "screenshot" | "trace" | "video" | "other";

export type AttachmentSnapshot = {
  name: string;
  contentType: string;
  kind: AttachmentKind;
  src: string;
};

export type TextAttachmentKind = "request" | "response" | "dom" | "other";

/** A small text attachment (API payload, error context, ARIA snapshot), redacted and truncated. */
export type TextAttachment = {
  name: string;
  contentType: string;
  kind: TextAttachmentKind;
  text: string;
  truncated: boolean;
};

export type AttemptSnapshot = {
  retry: number;
  status: TestStatus;
  durationMs: number;
  startTime: string;
  errorMessage?: string;
  errorStack?: string;
  errorSnippet?: string;
  errorLocation?: string;
  steps: StepSnapshot[];
  stdout?: string;
  stderr?: string;
  attachments: AttachmentSnapshot[];
  /** Text attachments inlined into the report (truncated at 8 KB each). */
  textAttachments?: TextAttachment[];
};

export type TestSnapshot = {
  id: string;
  title: string;
  titlePath: string[];
  file: string;
  line?: number;
  column?: number;
  project: string;
  tags: string[];
  timeoutMs?: number;
  expectedStatus: string;
  status: TestStatus;
  flaky: boolean;
  durationMs: number;
  attempts: AttemptSnapshot[];
  rootCause?: RootCause;
  /** The test carries a `healed` annotation (set by a healer after an applied fix). */
  healed?: boolean;
};

export type ClusterSnapshot = {
  id: string;
  category: FailureCategory;
  layer: FailureLayer;
  title: string;
  symptom: string;
  summary: string;
  confidence: number;
  count: number;
  impact: number;
  nextSteps: string[];
  avoid: string[];
  evidence: Evidence[];
  testIds: string[];
};

/** Tag of one raw diagnostic. SENSITIVE is a modifier tag, never a diagnostic category of its own. */
export type DiagnosticCategory = "ASSERTION" | "API" | "LOCATOR" | "TIMEOUT" | "NETWORK" | "OTHER";
export type IssueTag = DiagnosticCategory | "SENSITIVE";
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type IssueStatus = "FAILED" | "FLAKY" | "HEALED" | "PASSED";

/** One diagnostic rule that fired on one failed attempt. Several can describe the same failure. */
export type RawDiagnostic = {
  /** Deterministic 12-hex hash of category + file + line + normalized message. */
  hash: string;
  category: DiagnosticCategory;
  summary: string;
  codeSnippet: string;
  /** The GroupedIssue this diagnostic was merged into. */
  groupId: string;
  testId: string;
  file: string;
  line: number;
  retry: number;
};

export type CodeFrame = {
  startLine: number;
  failLine: number;
  lines: string[];
};

/** One root cause per failing (or flaky) test location: all diagnostics on the same test + file + line merged. */
export type GroupedIssue = {
  /** Deterministic 12-hex hash of testId + file + line. */
  groupId: string;
  testId: string;
  title: string;
  status: IssueStatus;
  primaryCategory: DiagnosticCategory;
  /** Unique, sorted, e.g. ["API", "ASSERTION", "SENSITIVE"]. */
  tags: IssueTag[];
  severity: Severity;
  /** True only for LOCATOR drift without SENSITIVE, ASSERTION or API tags. */
  healable: boolean;
  healerGuardrailReason?: string;
  file: string;
  line: number;
  column?: number;
  durationMs: number;
  /** All merged raw diagnostics (every hash is preserved). */
  diagnostics: RawDiagnostic[];
  diff?: { expected?: string; actual?: string };
  codeFrame?: CodeFrame;
  attachments?: {
    requestPayload?: string;
    responseBody?: string;
    domSnapshot?: string;
    tracePath?: string;
  };
};

export type HistoryStatus = "passed" | "failed" | "flaky" | "skipped";

/** Compact summary of one run, kept in history.json for trend charts and per-test stability dots. */
export type RunHistoryEntry = {
  runId: string;
  generatedAt: string;
  durationMs: number;
  tests: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  /** Status of each test id in that run. */
  statuses: Record<string, HistoryStatus>;
  /** Duration of each test id in that run (ms). */
  durations: Record<string, number>;
};

export type RunMeta = {
  runId?: string;
  branch?: string;
  commit?: string;
};

export type ReportPayload = {
  title: string;
  generatedAt: string;
  durationMs: number;
  status: string;
  workers?: number;
  baseURL?: string;
  totals: {
    tests: number;
    passed: number;
    failed: number;
    flaky: number;
    skipped: number;
    timedOut: number;
    interrupted: number;
  };
  clusters: ClusterSnapshot[];
  tests: TestSnapshot[];
  /** CI run number, branch and commit when known (from the environment). */
  meta?: RunMeta;
  /** Deduplicated root causes, one per failing/flaky test location. Absent in reports from older versions. */
  issues?: GroupedIssue[];
  /** Every raw diagnostic, flat (each also appears in its issue's `diagnostics`). */
  rawDiagnostics?: RawDiagnostic[];
};
