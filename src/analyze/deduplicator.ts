import type {
  AttemptSnapshot,
  DiagnosticCategory,
  GroupedIssue,
  IssueStatus,
  IssueTag,
  RawDiagnostic,
  RootCause,
  Severity,
  TestSnapshot,
} from "../types";
import { analyzeFailure, diagnoseAttempt } from "./classifier";
import { extractDiff, parseLocation, readCodeFrame, stripAnsi, type CodeFrameOptions } from "./code-frame";
import { normalizeSignature, shortHash } from "./fingerprint";

export type GroupOptions = Pick<CodeFrameOptions, "root" | "readSource">;

export type GroupedReport = { issues: GroupedIssue[]; rawDiagnostics: RawDiagnostic[] };

/** Most specific first: decides an issue's primary category when several diagnostics fired. */
const PRIMARY_ORDER: DiagnosticCategory[] = ["API", "LOCATOR", "NETWORK", "TIMEOUT", "ASSERTION", "OTHER"];
const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

type Group = {
  test: TestSnapshot;
  file: string;
  line: number;
  column?: number;
  diagnostics: RawDiagnostic[];
  sensitive: boolean;
  httpStatus?: number;
  /** Latest failed attempt and its root cause: the source of the diff, code frame and payloads. */
  attempt: AttemptSnapshot;
  cause: RootCause;
};

function isFailedAttempt(attempt: AttemptSnapshot): boolean {
  return attempt.status === "failed" || attempt.status === "timedOut" || attempt.status === "interrupted";
}

function issueStatus(test: TestSnapshot): IssueStatus | undefined {
  const failing = (test.status === "failed" || test.status === "timedOut" || test.status === "interrupted")
    && test.expectedStatus !== test.status;
  if (failing) return "FAILED";
  if (test.flaky) return test.healed ? "HEALED" : "FLAKY";
  return undefined;
}

/**
 * One GroupedIssue per failing or flaky test location (test id + file + failing line). Every diagnostic that
 * fired on that location is merged into it, so an API assertion shows as one root cause tagged
 * ASSERTION + API instead of two cards. Raw diagnostics keep their own hashes and are also returned flat.
 */
export function groupIssues(tests: TestSnapshot[], options: GroupOptions = {}): GroupedReport {
  const groups = new Map<string, Group>();
  for (const test of tests) {
    if (!issueStatus(test)) continue;
    for (const attempt of test.attempts.filter(isFailedAttempt)) {
      const cause = analyzeFailure(test, attempt);
      const location = parseLocation(attempt.errorLocation);
      const file = location?.file ?? test.file;
      const line = location?.line ?? test.line ?? 0;
      const groupId = shortHash(test.id, file, String(line));
      const diagnosis = diagnoseAttempt(test, attempt, cause);
      const group = groups.get(groupId) ?? {
        test, file, line, column: location?.column ?? test.column, diagnostics: [], sensitive: false, attempt, cause,
      };
      group.attempt = attempt;
      group.cause = cause;
      group.sensitive ||= diagnosis.sensitive;
      group.httpStatus = diagnosis.httpStatus ?? group.httpStatus;
      const message = normalizeSignature(firstLine(stripAnsi(attempt.errorMessage ?? "")));
      for (const finding of diagnosis.findings) {
        const hash = shortHash(finding.category, file, String(line), message);
        if (group.diagnostics.some((existing) => existing.hash === hash)) continue;
        group.diagnostics.push({
          hash, category: finding.category, summary: finding.summary, codeSnippet: "", groupId, testId: test.id, file, line, retry: attempt.retry,
        });
      }
      groups.set(groupId, group);
    }
  }

  const issues: GroupedIssue[] = [];
  for (const [groupId, group] of groups) issues.push(toIssue(groupId, group, options));
  issues.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return { issues, rawDiagnostics: issues.flatMap((issue) => issue.diagnostics) };
}

function toIssue(groupId: string, group: Group, options: GroupOptions): GroupedIssue {
  const { test, attempt, cause } = group;
  const categories = [...new Set(group.diagnostics.map((item) => item.category))];
  const tags = [...categories, ...(group.sensitive ? ["SENSITIVE" as const] : [])].sort() as IssueTag[];
  const primaryCategory = PRIMARY_ORDER.find((category) => categories.includes(category)) ?? "OTHER";
  const codeFrame = readCodeFrame(group.file, group.line, { ...options, snippet: attempt.errorSnippet });
  const failLine = codeFrame?.lines[codeFrame.failLine - codeFrame.startLine]?.trim() ?? "";
  for (const diagnostic of group.diagnostics) diagnostic.codeSnippet = failLine;
  const guard = guardrail(tags);
  const locator = cause.evidence.find((item) => item.label === "Locator")?.value;
  const text = attempt.textAttachments ?? [];
  const trace = [...test.attempts].reverse().flatMap((item) => item.attachments).find((item) => item.kind === "trace");
  const attachments: NonNullable<GroupedIssue["attachments"]> = {
    requestPayload: text.find((item) => item.kind === "request")?.text,
    responseBody: text.find((item) => item.kind === "response")?.text,
    domSnapshot: text.find((item) => item.kind === "dom")?.text,
    tracePath: trace?.src,
  };
  return {
    groupId,
    testId: test.id,
    title: test.title,
    status: issueStatus(test) ?? "FAILED",
    primaryCategory,
    tags,
    severity: computeSeverity(tags, { httpStatus: group.httpStatus, layer: cause.layer }),
    healable: guard === undefined,
    healerGuardrailReason: guard,
    file: group.file,
    line: group.line,
    column: group.column,
    durationMs: test.durationMs,
    diagnostics: group.diagnostics,
    diff: extractDiff(attempt.errorMessage, locator),
    codeFrame,
    attachments: Object.values(attachments).some(Boolean) ? attachments : undefined,
  };
}

/**
 * CRITICAL: security-sensitive. HIGH: server errors (5xx) and product-layer data mismatches.
 * MEDIUM: other API, locator, timeout and assertion failures. LOW: everything else (environment, runtime).
 */
export function computeSeverity(tags: IssueTag[], context: { httpStatus?: number; layer?: RootCause["layer"] } = {}): Severity {
  if (tags.includes("SENSITIVE")) return "CRITICAL";
  if (tags.includes("API") && context.httpStatus !== undefined && context.httpStatus >= 500) return "HIGH";
  if ((tags.includes("API") || tags.includes("ASSERTION")) && context.layer === "product") return "HIGH";
  if (tags.some((tag) => tag === "API" || tag === "LOCATOR" || tag === "TIMEOUT" || tag === "ASSERTION")) return "MEDIUM";
  return "LOW";
}

/** Undefined when the issue is safe for an auto-healer (pure locator drift); otherwise why it is locked. */
export function guardrail(tags: IssueTag[]): string | undefined {
  if (tags.includes("SENSITIVE")) return "Security-sensitive check: never auto-patch; a person must confirm the behaviour.";
  if (tags.includes("API")) return "Backend / API failure: fix the service or the contract, not the test.";
  if (tags.includes("ASSERTION")) return "Assertion on product data: a heal would hide a real regression.";
  if (!tags.includes("LOCATOR")) return "Not a locator drift: nothing for the healer to repair.";
  return undefined;
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? "";
}
