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
};
