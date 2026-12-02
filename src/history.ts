import * as fs from "node:fs";
import { isUnexpectedFailure } from "./stats";
import type { HistoryStatus, ReportPayload, RunHistoryEntry, TestSnapshot } from "./types";

/** Runs kept in history.json (enough for the 10-run trend chart and 7-run stability dots). */
export const MAX_HISTORY = 20;
export const STABILITY_RUNS = 7;

export function historyStatus(test: TestSnapshot): HistoryStatus {
  if (test.flaky) return "flaky";
  if (isUnexpectedFailure(test)) return "failed";
  if (test.status === "skipped") return "skipped";
  return "passed";
}

/** The compact history entry of one report. */
export function historyEntry(payload: ReportPayload): RunHistoryEntry {
  const statuses: Record<string, HistoryStatus> = {};
  const durations: Record<string, number> = {};
  for (const test of payload.tests) {
    statuses[test.id] = historyStatus(test);
    durations[test.id] = test.durationMs;
  }
  const values = Object.values(statuses);
  return {
    runId: payload.meta?.runId ?? payload.generatedAt,
    generatedAt: payload.generatedAt,
    durationMs: payload.durationMs,
    tests: values.length,
    passed: values.filter((status) => status === "passed").length,
    failed: values.filter((status) => status === "failed").length,
    flaky: values.filter((status) => status === "flaky").length,
    skipped: values.filter((status) => status === "skipped").length,
    statuses,
    durations,
  };
}

/** Previous runs plus this one, oldest first, one entry per run id (the later one wins), capped at MAX_HISTORY. */
export function appendHistory(previous: RunHistoryEntry[], entry: RunHistoryEntry, max = MAX_HISTORY): RunHistoryEntry[] {
  const byRun = new Map<string, RunHistoryEntry>();
  for (const item of [...previous, entry]) byRun.set(item.runId, item);
  return [...byRun.values()]
    .sort((a, b) => a.generatedAt.localeCompare(b.generatedAt))
    .slice(-max);
}

/** history.json content, or [] when missing or invalid. Entries with the wrong shape are dropped. */
export function readHistory(file: string): RunHistoryEntry[] {
  try {
    if (!fs.existsSync(file)) return [];
    const data: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(data) ? data.filter(isHistoryEntry) : [];
  } catch {
    return [];
  }
}

function isHistoryEntry(value: unknown): value is RunHistoryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.runId === "string" && typeof entry.generatedAt === "string"
    && typeof entry.durationMs === "number" && typeof entry.tests === "number"
    && typeof entry.passed === "number" && typeof entry.failed === "number"
    && typeof entry.flaky === "number" && typeof entry.skipped === "number"
    && !!entry.statuses && typeof entry.statuses === "object"
    && !!entry.durations && typeof entry.durations === "object";
}

/** Status of a test in the last `runs` runs, oldest first; runs where the test did not exist are left out. */
export function lastNStatuses(history: RunHistoryEntry[], testId: string, runs = STABILITY_RUNS): Array<{ runId: string; status: HistoryStatus }> {
  return history
    .filter((entry) => entry.statuses[testId] !== undefined)
    .slice(-runs)
    .map((entry) => ({ runId: entry.runId, status: entry.statuses[testId] }));
}

/** Median duration of a test over the runs before the latest one, or undefined without enough data. */
export function baselineDuration(history: RunHistoryEntry[], testId: string): number | undefined {
  const previous = history.slice(0, -1).map((entry) => entry.durations[testId]).filter((value): value is number => typeof value === "number");
  if (previous.length < 2) return undefined;
  const sorted = [...previous].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
