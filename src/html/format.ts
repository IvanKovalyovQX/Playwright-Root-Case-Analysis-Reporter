import { isUnexpectedFailure } from "../stats";
import type { TestSnapshot } from "../types";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function fmtMs(ms: number): string {
  if (ms < 1000)
    return `${ms}ms`;
  if (ms < 60000)
    return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

/** JSON safe inside a <script> element: cannot close the tag or break the line. */
export function jsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export type ItemStatus = "failed" | "passed" | "flaky" | "healed" | "skipped";

/** Status used by the filter pills. Known failures (`test.fail()`) count as passed, like Playwright. */
export function itemStatus(test: TestSnapshot): ItemStatus {
  if (test.healed && test.status !== "skipped" && !isUnexpectedFailure(test)) return "healed";
  if (test.flaky) return "flaky";
  if (isUnexpectedFailure(test)) return "failed";
  if (test.status === "skipped") return "skipped";
  return "passed";
}

export function location(file: string, line?: number): string {
  return line ? `${file}:${line}` : file;
}

/** Pretty-printed JSON when the text parses, otherwise the text unchanged. */
export function prettyPayload(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

const TAG_COLOR: Record<string, string> = {
  ASSERTION: "c-indigo", API: "c-sky", LOCATOR: "c-amber", SENSITIVE: "c-red", TIMEOUT: "c-amber", NETWORK: "c-purple", OTHER: "c-slate",
  HEALABLE: "c-purple", CRITICAL: "c-red", HIGH: "c-amber", MEDIUM: "c-amber", LOW: "c-sky",
};
const STATUS_COLOR: Record<ItemStatus, string> = { failed: "c-red", passed: "c-green", flaky: "c-amber", healed: "c-purple", skipped: "c-slate" };

export function tagClass(tag: string): string {
  return TAG_COLOR[tag] ?? "c-slate";
}

export function tagPill(tag: string): string {
  return `<span class="pill ${tagClass(tag)}">${escapeHtml(tag)}</span>`;
}

export function statusPill(status: ItemStatus): string {
  return `<span class="pill ${STATUS_COLOR[status]}">${status}</span>`;
}

/** Short run name: "#148" for CI run numbers, otherwise the date. */
export function runName(runId: string, generatedAt?: string): string {
  if (/^\d+$/.test(runId)) return `#${runId}`;
  const date = new Date(generatedAt ?? runId);
  return Number.isNaN(date.getTime()) ? runId.slice(0, 10) : date.toISOString().slice(5, 16).replace("T", " ");
}
