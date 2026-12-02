export { analyzeFailure, clusterFailures, diagnoseAttempt } from "./classifier";
export type { AttemptDiagnosis, DiagnosticFinding } from "./classifier";
export { computeSeverity, groupIssues, guardrail } from "./deduplicator";
export type { GroupedReport, GroupOptions } from "./deduplicator";
export { extractDiff, parseLocation, readCodeFrame, stripAnsi } from "./code-frame";
export { normalizeSignature, shortHash } from "./fingerprint";
