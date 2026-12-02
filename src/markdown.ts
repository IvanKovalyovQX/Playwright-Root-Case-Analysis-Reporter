import { redact } from "./redact";
import { runStats } from "./stats";
import type { GroupedIssue, ReportPayload } from "./types";

/**
 * Compact Markdown summary of a run (for the GitHub Actions job summary or a PR comment).
 * Deliberately excludes raw error text, stdout/stderr and attachments: those can contain tokens or
 * personal data and stay in the HTML report only. The only values taken from errors are each root
 * cause's short, redacted expected/actual pair, inside a collapsed <details> block.
 */

const MAX_TESTS = 30;
const MAX_SNIPPET = 300;

export type MarkdownOptions = {
  /** Link to the full HTML report (artifact or Pages URL), shown under the heading. */
  reportUrl?: string;
};

export function renderMarkdown(payload: ReportPayload, options: MarkdownOptions = {}): string {
  const projects = [...new Set(payload.tests.map((test) => test.project).filter(Boolean))].sort();
  // Counted like Playwright: a `test.fail()` test that fails as expected is a pass, shown separately.
  const stats = runStats(payload);
  const { failing, clusters, ok } = stats;
  const lines: string[] = [];

  lines.push(`## ${ok ? "✅" : "❌"} ${cell(payload.title)}${projects.length ? ` — ${projects.map(cell).join(", ")}` : ""}`);
  lines.push("");
  if (options.reportUrl) lines.push(`[Open the full RCA report](${options.reportUrl})`, "");
  lines.push("| Tests | Passed | Failed | Timed out | Known failures | Flaky | Skipped | Duration |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  lines.push(
    `| ${stats.tests} | ${stats.passed} | ${stats.failed} | ${stats.timedOut} | ${stats.knownFailures} | ${stats.flaky} | ${stats.skipped} | ${duration(payload.durationMs)} |`,
  );

  const { issues, rawDiagnostics } = stats;
  if (issues.length) {
    const deduped = rawDiagnostics.length > issues.length ? `, deduplicated from ${rawDiagnostics.length} diagnostics` : "";
    lines.push("", `### Root causes (${issues.length}${deduped})`, "");
    for (const issue of issues.slice(0, MAX_TESTS)) lines.push(...issueLines(issue));
    if (issues.length > MAX_TESTS) lines.push(`…and ${issues.length - MAX_TESTS} more in the full report.`, "");
  }

  if (clusters.length) {
    lines.push("", "### Shared root causes", "");
    lines.push("| Layer | Root cause | Tests | Confidence | Next step |");
    lines.push("| --- | --- | ---: | ---: | --- |");
    for (const cluster of clusters) {
      lines.push(
        `| ${cell(cluster.layer)} | **${cell(cluster.title)}**<br>${cell(cluster.summary)} | ${cluster.count} | ${cluster.confidence}% | ${cell(cluster.nextSteps[0] ?? "-")} |`,
      );
    }
  }

  if (failing.length) {
    lines.push("", "### Failed tests", "");
    lines.push("| Test | Project | Location | Root cause |");
    lines.push("| --- | --- | --- | --- |");
    for (const test of failing.slice(0, MAX_TESTS)) {
      const location = `${test.file}${test.line ? `:${test.line}` : ""}`;
      const cause = test.rootCause ? `${test.rootCause.category} (${test.rootCause.layer})` : "-";
      lines.push(`| ${cell(test.title)} | ${cell(test.project)} | \`${cell(location)}\` | ${cell(cause)} |`);
    }
    if (failing.length > MAX_TESTS) lines.push("", `…and ${failing.length - MAX_TESTS} more in the full report.`);
  }
  if (!payload.tests.length) lines.push("", "No tests ran.");
  return `${lines.join("\n")}\n`;
}

function issueLines(issue: GroupedIssue): string[] {
  const badges = [`**[${issue.severity}]**`, issue.healable ? "**[HEALABLE]**" : "", issue.status === "FLAKY" ? "**[FLAKY]**" : ""]
    .filter(Boolean)
    .join(" ");
  const tags = issue.tags.map((tag) => `\`${tag}\``).join(" ");
  const hashes = issue.diagnostics.map((item) => `\`${item.hash}\``).join(", ");
  const lines = [`${badges} ${tags} **${cell(issue.title)}** — \`${cell(`${issue.file}:${issue.line}`)}\` · ${hashes}`];
  const block: string[] = [];
  if (issue.diff?.expected !== undefined) block.push(`expected: ${snippet(issue.diff.expected)}`);
  if (issue.diff?.actual !== undefined) block.push(`actual:   ${snippet(issue.diff.actual)}`);
  const frame = issue.codeFrame;
  const failLine = frame?.lines[frame.failLine - frame.startLine];
  if (frame && failLine !== undefined) block.push(`> ${frame.failLine} | ${snippet(failLine.trim())}`);
  if (block.length) {
    lines.push("", `<details><summary>${issue.diff ? "Diff and source" : "Source"}</summary>`, "", "```text", ...block, "```", "", "</details>");
  }
  lines.push("");
  return lines;
}

/** One redacted line for a fenced code block: no fence breaks, no line breaks, bounded length. */
function snippet(value: string): string {
  const flat = redact(value).replace(/\s*\r?\n\s*/g, " ").replace(/`{3,}/g, "'''");
  return flat.length > MAX_SNIPPET ? `${flat.slice(0, MAX_SNIPPET)}…` : flat;
}

/** Make text safe inside a Markdown table cell: no pipes, line breaks or HTML. */
function cell(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "'")
    .replace(/\s*\r?\n\s*/g, " ")
    .trim();
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
