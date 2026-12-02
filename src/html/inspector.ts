import { baselineDuration, historyStatus, lastNStatuses, STABILITY_RUNS } from "../history";
import { redact } from "../redact";
import type {
  AttachmentSnapshot,
  AttemptSnapshot,
  ClusterSnapshot,
  GroupedIssue,
  HistoryStatus,
  RootCause,
  RunHistoryEntry,
  Severity,
  StepSnapshot,
  TestSnapshot,
} from "../types";
import { escapeHtml as esc, fmtMs, itemStatus, location, prettyPayload, runName, statusPill, tagPill } from "./format";

/** Diagnostic inspector (right pane): one panel per issue or test, with Overview, Network/DOM and Steps & History tabs. */

const MAX_STEPS = 80;
const SEVERITY_LABEL: Record<Severity, string> = {
  CRITICAL: "Critical security",
  HIGH: "High · product regression",
  MEDIUM: "Medium · test or flow health",
  LOW: "Low · environment",
};

export type PanelContext = {
  history: RunHistoryEntry[];
  cluster?: ClusterSnapshot;
};

export function renderPanel(key: string, index: number, test: TestSnapshot, issue: GroupedIssue | undefined, ctx: PanelContext, open: boolean): string {
  const id = `p${index}`;
  const status = itemStatus(test);
  const attempt = failedAttempt(test) ?? test.attempts.at(-1);
  const cause = issue ? test.rootCause : undefined;
  const steps = attempt?.steps.length ?? 0;
  const isApi = issue?.tags.includes("API") ?? false;
  const tabs: Array<[string, string, string]> = [
    ["overview", issue ? "Overview & Diff" : "Overview", overviewTab(test, issue, cause, attempt, ctx)],
    ["context", isApi ? "Network & Payload" : "DOM & Trace", contextTab(test, issue, attempt)],
    ["steps", `Steps & History (${steps})`, stepsTab(test, attempt, ctx.history)],
  ];
  const file = location(issue?.file ?? test.file, issue?.line ?? test.line);
  const runs = stabilityRuns(test, ctx.history);
  const hashes = issue?.diagnostics.map((item) => item.hash) ?? [];
  return `<section class="inspect" data-panel="${esc(key)}" aria-labelledby="${id}-title"${open ? "" : " hidden"}>
  <div class="inspect-head">
    <div class="chips">${statusPill(status)}${(issue?.tags ?? []).map(tagPill).join("")}${issue?.healable ? tagPill("HEALABLE") : ""}${
      test.expectedStatus === "failed" && test.status === "failed" ? `<span class="pill">known failure</span>` : ""
    }${test.project ? `<span class="pill" style="border:0;background:none;text-transform:none">project: ${esc(test.project)}</span>` : ""}</div>
    <h2 id="${id}-title">${esc(test.title)}</h2>
    <div class="meta">
      <span class="runs7" title="Last ${runs.length} run${runs.length === 1 ? "" : "s"}, oldest first">${runs.length}-run: ${runs.map((run) => `<i class="${run.status}" title="${esc(runName(run.runId))}: ${run.status}"></i>`).join("")}<span class="sr-only">${runs.map((run) => run.status).join(", ")}</span></span>
      <span>Duration: <b>${fmtMs(test.durationMs)}</b></span>
      ${issue ? `<span class="pill ${issue.severity === "CRITICAL" ? "c-red" : issue.severity === "LOW" ? "c-sky" : "c-amber"}">${issue.severity}</span>` : ""}
    </div>
    <div class="pathbox">
      <span>${esc(file)}</span>
      ${hashes.length ? `<span class="hashes">Hashes: ${hashes.map(esc).join(", ")} · group ${esc(issue!.groupId)}</span>` : ""}
      <span><button type="button" class="linkish" data-copy="${esc(file)}">Copy path</button></span>
    </div>
  </div>
  <div class="tabs" role="tablist" aria-label="Details">
    ${tabs.map(([name, label], i) => `<button type="button" class="tab" role="tab" id="${id}-tab-${name}" aria-controls="${id}-${name}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(label)}</button>`).join("")}
  </div>
  ${tabs.map(([name, , body], i) => `<div class="tabpanel" role="tabpanel" id="${id}-${name}" aria-labelledby="${id}-tab-${name}"${i === 0 ? "" : " hidden"}>${body}</div>`).join("\n  ")}
</section>`;
}

function failedAttempt(test: TestSnapshot): AttemptSnapshot | undefined {
  return [...test.attempts].reverse().find((attempt) => attempt.status === "failed" || attempt.status === "timedOut" || attempt.status === "interrupted");
}

export function stabilityRuns(test: TestSnapshot, history: RunHistoryEntry[]): Array<{ runId: string; status: HistoryStatus }> {
  const runs = history.length ? lastNStatuses(history, test.id, STABILITY_RUNS) : [];
  return runs.length ? runs : [{ runId: "now", status: historyStatus(test) }];
}

function overviewTab(test: TestSnapshot, issue: GroupedIssue | undefined, cause: RootCause | undefined, attempt: AttemptSnapshot | undefined, ctx: PanelContext): string {
  if (!issue) {
    const status = itemStatus(test);
    const label = status === "skipped" ? "Skipped" : status === "healed" ? "Healed · passed on verification" : status === "flaky" ? "Flaky · passed on retry" : "Healthy check";
    const text = status === "skipped"
      ? "This test did not run."
      : `Finished in ${fmtMs(test.durationMs)} after ${test.attempts.length} attempt${test.attempts.length === 1 ? "" : "s"}.`;
    return `<div class="triage OK"><span class="kicker">${label}</span><p>${esc(text)}</p></div>${
      test.tags.length ? `<div class="chips">${test.tags.map((tag) => `<span class="pill">${esc(tag)}</span>`).join("")}</div>` : ""
    }${screenshots(test)}`;
  }
  const parts: string[] = [];
  const guardLine = issue.healable
    ? "Healer: Healable candidate. Locator drift with no assertion, API or security signal; a person still approves the fix."
    : `Healer Guardrail: Blocked by Guardrail: ${issue.healerGuardrailReason ?? "not safe to auto-patch."}`;
  parts.push(`<div class="triage ${issue.severity}">
    <span class="kicker">Triage classification: ${esc(SEVERITY_LABEL[issue.severity])} / ${esc(cause?.title ?? issue.primaryCategory)}</span>
    <button type="button" class="btn" data-copy="${esc(issueTicket(test, issue, cause))}">Copy Jira Bug Report</button>
    <p>${esc(cause?.summary ?? "")} ${esc(impactNote(issue))}</p>
    <span class="guardline">${esc(guardLine)}</span>
  </div>`);
  if (issue.diff && (issue.diff.expected !== undefined || issue.diff.actual !== undefined)) {
    const matcher = cause?.evidence.find((item) => item.label === "Matcher")?.value;
    parts.push(`<div><h3>Expected vs. Actual${matcher ? ` (${esc(matcher)})` : ""}</h3><div class="diff">
      <div class="exp"><h4>Expected</h4><pre>${esc(issue.diff.expected ?? "—")}</pre></div>
      <div class="act"><h4>Actual (Regression)</h4><pre>${esc(issue.diff.actual ?? "—")}</pre></div>
    </div></div>`);
  }
  if (issue.codeFrame) {
    const frame = issue.codeFrame;
    parts.push(`<div><h3>Source Code Context <span class="mono">${esc(location(issue.file, frame.failLine))}</span></h3><pre class="code">${frame.lines
      .map((text, i) => {
        const no = frame.startLine + i;
        return `<span${no === frame.failLine ? ` class="fail"` : ""}><i>${no}</i>${esc(text)}</span>`;
      })
      .join("")}</pre></div>`);
  }
  parts.push(`<div><h3>Diagnostics (${issue.diagnostics.length})</h3><ul class="diag-list">${issue.diagnostics
    .map((item) => `<li data-hash="${esc(item.hash)}">${tagPill(item.category)}<code>${esc(item.hash)}</code><span>${esc(item.summary)}</span></li>`)
    .join("")}</ul></div>`);
  if (cause) {
    parts.push(`<div><h3>Do</h3><ol class="steps">${cause.nextSteps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol>${
      cause.avoid.length ? `<h3 style="margin-top:12px">Do not</h3><ul class="avoid">${cause.avoid.map((step) => `<li>${esc(step)}</li>`).join("")}</ul>` : ""
    }</div>`);
    if (cause.evidence.length) {
      parts.push(`<div><h3>Evidence</h3><dl class="evidence">${cause.evidence.map((item) => `<div><dt>${esc(item.label)}</dt><dd>${esc(item.value)}</dd></div>`).join("")}</dl></div>`);
    }
  }
  if (ctx.cluster && ctx.cluster.count > 1) {
    parts.push(`<p class="note">Same root cause as ${ctx.cluster.count - 1} other failing test${ctx.cluster.count === 2 ? "" : "s"} (${esc(ctx.cluster.title)}).</p>`);
  }
  parts.push(screenshots(test, cause));
  if (attempt?.errorMessage) {
    parts.push(`<details class="raw"><summary>Full error and stack</summary><pre>${esc(attempt.errorMessage)}${attempt.errorStack ? `\n\n${esc(attempt.errorStack)}` : ""}</pre><button type="button" class="btn" data-copy="${esc(attempt.errorMessage)}">Copy error</button></details>`);
  }
  return parts.join("\n");
}

export function impactNote(issue: GroupedIssue): string {
  const tags = issue.tags;
  if (issue.severity === "CRITICAL") return "Security-sensitive behaviour changed (auth, roles or permissions): treat as a release blocker until a person confirms it.";
  if (tags.includes("API") && issue.severity === "HIGH") return "The service returns an error or wrong data for this request: users of this endpoint are affected.";
  if (issue.severity === "HIGH") return "The product shows different data or behaviour than the test expects: a likely user-facing regression.";
  if (tags.includes("LOCATOR") && issue.healable) return "Most likely test drift (selector changed): low user impact, but this flow is unguarded until the test is fixed.";
  if (tags.includes("TIMEOUT")) return "The flow is slower than its budget or stuck: check whether users see the same delay before raising timeouts.";
  if (tags.includes("NETWORK")) return "The environment could not reach a service: product impact is unlikely, the run's results are unreliable.";
  return "Impact unclear: confirm whether the product or the test is wrong before changing either.";
}

function issueTicket(test: TestSnapshot, issue: GroupedIssue, cause: RootCause | undefined): string {
  const lines = [
    `### [${issue.severity}] ${cause?.title ?? "Test failure"}: ${test.title}`,
    "",
    `**Test:** ${test.titlePath.filter(Boolean).join(" › ") || test.title} (${test.project})`,
    `**Location:** \`${location(issue.file, issue.line)}\``,
    `**Tags:** ${issue.tags.join(", ")} · **Healer:** ${issue.healable ? "healable" : `locked — ${issue.healerGuardrailReason ?? ""}`}`,
  ];
  if (cause) lines.push(`**Root cause:** ${cause.summary}`);
  lines.push(`**Impact:** ${impactNote(issue)}`);
  if (issue.diff?.expected !== undefined || issue.diff?.actual !== undefined) {
    lines.push("", "```diff", `- expected: ${redact(issue.diff?.expected ?? "")}`, `+ actual:   ${redact(issue.diff?.actual ?? "")}`, "```");
  }
  lines.push("", `**Diagnostics:** ${issue.diagnostics.map((item) => `${item.category} \`${item.hash}\``).join(", ")}`);
  if (cause?.nextSteps.length) lines.push("", "**Next steps:**", ...cause.nextSteps.map((step, i) => `${i + 1}. ${step}`));
  return lines.join("\n");
}

function attachmentsOf(test: TestSnapshot): AttachmentSnapshot[] {
  return test.attempts.flatMap((attempt) => attempt.attachments ?? []);
}

function screenshots(test: TestSnapshot, cause?: RootCause): string {
  if (cause?.category === "api") return "";
  const shots = attachmentsOf(test).filter((item) => item.kind === "screenshot");
  if (!shots.length) return "";
  return `<div><h3>Screenshots</h3><div class="shots">${shots
    .map((shot) => `<a href="${esc(shot.src)}" target="_blank" rel="noreferrer"><img src="${esc(shot.src)}" alt="${esc(shot.name)}" loading="lazy" /></a>`)
    .join("")}</div></div>`;
}

function payloadBlock(title: string, text: string, truncated?: boolean): string {
  return `<div class="payload"><div class="row"><h3>${esc(title)}</h3><button type="button" class="linkish" data-copy="${esc(text)}">Copy</button></div><pre>${esc(prettyPayload(text))}</pre>${
    truncated ? `<p class="note">Truncated at 8 KB.</p>` : ""
  }</div>`;
}

function contextTab(test: TestSnapshot, issue: GroupedIssue | undefined, attempt: AttemptSnapshot | undefined): string {
  const parts: string[] = [];
  const texts = attempt?.textAttachments ?? [];
  const truncated = (kind: string) => texts.find((item) => item.kind === kind)?.truncated;
  const evidence = (label: string) => test.rootCause?.evidence.find((item) => item.label === label)?.value;
  const endpoint = evidence("Endpoint") ?? evidence("URL");
  if (issue && endpoint) {
    const status = evidence("Status") ?? (issue.diff?.actual && /^[1-5]\d{2}$/.test(issue.diff.actual) ? issue.diff.actual : undefined);
    parts.push(`<div class="callbar"><span class="endpoint">${evidence("Method") ? `<span class="pill c-sky">${esc(evidence("Method")!)}</span>` : ""}${esc(endpoint)}</span>${
      status ? `<span class="${Number(status) >= 400 ? "sev-text-CRITICAL" : "sev-text-LOW"}">HTTP ${esc(status)}</span>` : ""
    }</div>`);
  }
  if (issue?.attachments?.requestPayload) parts.push(payloadBlock("Request Payload", issue.attachments.requestPayload, truncated("request")));
  if (issue?.attachments?.responseBody) parts.push(payloadBlock("Response Body", issue.attachments.responseBody, truncated("response")));
  if (issue?.attachments?.domSnapshot) parts.push(payloadBlock("Accessibility Tree / DOM Context", issue.attachments.domSnapshot, truncated("dom")));
  for (const item of texts.filter((text) => !issue || text.kind === "other")) parts.push(payloadBlock(item.name, item.text, item.truncated));
  const apiMessage = evidence("API message");
  if (issue && apiMessage && !issue.attachments?.responseBody) parts.push(payloadBlock("API message", apiMessage));
  const files = attachmentsOf(test).filter((item) => item.kind !== "screenshot");
  if (files.length) {
    parts.push(`<div class="artifacts"><h3>Traces and files</h3>${files
      .map((item) => {
        if (item.kind === "video") return `<video controls src="${esc(item.src)}"></video>`;
        if (item.kind === "trace") {
          return `<p class="note">Trace: <a href="${esc(item.src)}" download>${esc(item.name)}.zip</a> · open locally with <code>npx playwright show-trace rca-report/${esc(item.src)}</code></p>`;
        }
        return `<p class="note"><a href="${esc(item.src)}" target="_blank" rel="noreferrer">${esc(item.name)}</a></p>`;
      })
      .join("")}</div>`);
  }
  if (attempt?.stdout) parts.push(`<details class="raw"><summary>stdout</summary><pre>${esc(attempt.stdout)}</pre></details>`);
  if (attempt?.stderr) parts.push(`<details class="raw"><summary>stderr</summary><pre>${esc(attempt.stderr)}</pre></details>`);
  if (!parts.length) {
    parts.push(`<p class="note">No network payload, DOM snapshot or trace was attached. Attach them with <code>testInfo.attach("response", { body, contentType: "application/json" })</code> or set <code>trace: "retain-on-failure"</code>.</p>`);
  }
  return parts.join("\n");
}

function stepsTab(test: TestSnapshot, attempt: AttemptSnapshot | undefined, history: RunHistoryEntry[]): string {
  const parts: string[] = [];
  const steps = (attempt?.steps ?? []).slice(0, MAX_STEPS);
  if (attempt && steps.length) parts.push(waterfall(attempt, steps));
  else parts.push(`<p class="note">No steps were recorded.</p>`);
  if ((attempt?.steps.length ?? 0) > MAX_STEPS) parts.push(`<p class="note">First ${MAX_STEPS} of ${attempt!.steps.length} steps shown.</p>`);
  if (test.attempts.length > 1) {
    parts.push(`<div><h3>Attempts</h3><div class="attempts">${test.attempts
      .map((item) => `<span class="pill ${item.status === "passed" ? "c-green" : item.status === "skipped" ? "" : "c-red"}">#${item.retry + 1} ${esc(item.status)} · ${fmtMs(item.durationMs)}</span>`)
      .join("")}</div></div>`);
  }
  parts.push(stability(test, history));
  return parts.join("\n");
}

function waterfall(attempt: AttemptSnapshot, steps: StepSnapshot[]): string {
  let cursor = 0;
  const placed = steps.map((step) => {
    const offset = step.offsetMs ?? cursor;
    if (step.offsetMs === undefined && !step.depth) cursor += step.durationMs;
    return { step, offset };
  });
  const total = Math.max(attempt.durationMs, ...placed.map(({ step, offset }) => offset + step.durationMs), 1);
  const pct = (value: number) => Math.min(100, Math.max(0, (value / total) * 100)).toFixed(2);
  return `<div><h3>Execution Waterfall <span class="mono">attempt #${attempt.retry + 1} · ${fmtMs(attempt.durationMs)}</span></h3><ol class="waterfall">${placed
    .map(({ step, offset }, i) => `<li${step.error ? ` class="err"` : ""}><span class="ic" aria-hidden="true">${step.error ? "✕" : "✓"}</span><span class="st" style="padding-left:${(step.depth ?? 0) * 12}px" title="${esc(step.title)}">${i + 1}. ${esc(step.title)}${step.error ? `<span class="sr-only"> (failed)</span>` : ""}</span><span class="track" aria-hidden="true"><span style="left:${pct(offset)}%;width:${pct(step.durationMs)}%"></span></span><span class="d">${fmtMs(step.durationMs)}</span></li>`)
    .join("")}</ol></div>`;
}

function stability(test: TestSnapshot, history: RunHistoryEntry[]): string {
  const runs = stabilityRuns(test, history);
  const range = runs.length > 1 ? ` (${runName(runs[0].runId)} → ${runName(runs[runs.length - 1].runId)})` : "";
  const parts = [`<div class="stability-box"><h3>${runs.length}-Run Stability History${esc(range)}</h3><ol class="stability">${runs
    .map((run) => `<li class="${run.status}"><span>${esc(run.runId === "now" ? "now" : runName(run.runId))}</span><b>${run.status}</b></li>`)
    .join("")}</ol>`];
  if (history.length < 2) parts.push(`<p class="note" style="margin-top:8px">History builds up in history.json next to the report, one entry per run.</p>`);
  const baseline = baselineDuration(history, test.id);
  if (baseline !== undefined) {
    const slower = test.durationMs > baseline * 1.5 && test.durationMs - baseline > 500;
    parts.push(`<p class="note${slower ? " warn" : ""}" style="margin-top:8px">${slower ? "Duration regression: " : "Duration: "}${fmtMs(test.durationMs)} now vs. median ${fmtMs(Math.round(baseline))} over previous runs.</p>`);
  }
  return `${parts.join("")}</div>`;
}
