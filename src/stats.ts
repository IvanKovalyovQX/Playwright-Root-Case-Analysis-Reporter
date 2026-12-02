import { groupIssues } from "./analyze";
import type { ClusterSnapshot, GroupedIssue, RawDiagnostic, ReportPayload, TestSnapshot } from "./types";

export type SpecDuration = { file: string; durationMs: number; tests: number };

/** Run numbers counted like Playwright: a `test.fail()` test that fails as expected is a pass. */
export type RunStats = {
  tests: number;
  passed: number;
  failed: number;
  timedOut: number;
  /** Expected failures (`test.fail()`), counted as passed and shown separately. */
  knownFailures: number;
  flaky: number;
  skipped: number;
  /** Unexpected failures, timeouts and interruptions. */
  failing: TestSnapshot[];
  /** Root causes of unexpected failures only, with counts limited to those tests. */
  clusters: ClusterSnapshot[];
  ok: boolean;
  /** Deduplicated root causes (failing and flaky test locations). */
  issues: GroupedIssue[];
  rawDiagnostics: RawDiagnostic[];
  rootCauseCount: number;
  /** Share of raw diagnostics removed by grouping, 0..1 (9 diagnostics → 5 root causes = 0.44). */
  deduplicationRatio: number;
  healableCount: number;
  guardrailLockedCount: number;
  criticalSecurityCount: number;
  /** Spec files with the longest total test time, top 5. */
  slowestSpecs: SpecDuration[];
  avgDurationMs: number;
  p95DurationMs: number;
};

export function isUnexpectedFailure(test: TestSnapshot): boolean {
  return (test.status === "failed" || test.status === "timedOut" || test.status === "interrupted") && test.expectedStatus !== test.status;
}

export function runStats(payload: ReportPayload): RunStats {
  const { totals } = payload;
  const failing = payload.tests.filter(isUnexpectedFailure);
  const failingIds = new Set(failing.map((test) => test.id));
  const failed = failing.filter((test) => test.status !== "timedOut").length;
  const grouped = payload.issues && payload.rawDiagnostics
    ? { issues: payload.issues, rawDiagnostics: payload.rawDiagnostics }
    : groupIssues(payload.tests, { readSource: false });
  const { issues, rawDiagnostics } = grouped;
  const ran = payload.tests.filter((test) => test.status !== "skipped").map((test) => test.durationMs);
  return {
    tests: totals.tests,
    passed: totals.tests - failing.length - totals.flaky - totals.skipped,
    failed,
    timedOut: failing.length - failed,
    knownFailures: payload.tests.filter((test) => test.status === "failed" && test.expectedStatus === "failed").length,
    flaky: totals.flaky,
    skipped: totals.skipped,
    failing,
    clusters: payload.clusters
      .map((cluster) => ({ ...cluster, count: cluster.testIds.filter((id) => failingIds.has(id)).length }))
      .filter((cluster) => cluster.count > 0),
    ok: !failing.length && payload.status === "passed",
    issues,
    rawDiagnostics,
    rootCauseCount: issues.length,
    deduplicationRatio: rawDiagnostics.length ? 1 - issues.length / rawDiagnostics.length : 0,
    healableCount: issues.filter((issue) => issue.healable).length,
    guardrailLockedCount: issues.filter((issue) => !issue.healable).length,
    criticalSecurityCount: issues.filter((issue) => issue.severity === "CRITICAL").length,
    slowestSpecs: slowestSpecs(payload.tests),
    avgDurationMs: ran.length ? Math.round(ran.reduce((sum, value) => sum + value, 0) / ran.length) : 0,
    p95DurationMs: percentile(ran, 0.95),
  };
}

export function slowestSpecs(tests: TestSnapshot[], limit = 5): SpecDuration[] {
  const byFile = new Map<string, SpecDuration>();
  for (const test of tests) {
    const spec = byFile.get(test.file) ?? { file: test.file, durationMs: 0, tests: 0 };
    spec.durationMs += test.durationMs;
    spec.tests += 1;
    byFile.set(test.file, spec);
  }
  return [...byFile.values()].sort((a, b) => b.durationMs - a.durationMs || a.file.localeCompare(b.file)).slice(0, limit);
}

/** Nearest-rank percentile (p in 0..1); 0 for no values. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}
