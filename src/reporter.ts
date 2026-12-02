import { appendFile, copyFile, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";
import { analyzeFailure, clusterFailures, groupIssues } from "./analyze";
import { appendHistory, historyEntry, readHistory } from "./history";
import { renderReport } from "./html";
import { renderMarkdown } from "./markdown";
import { redact, truncate } from "./redact";
import type {
  AttachmentKind,
  AttachmentSnapshot,
  AttemptSnapshot,
  RcaReporterOptions,
  ReportPayload,
  RunMeta,
  TextAttachment,
  TextAttachmentKind,
  StepSnapshot,
  TestSnapshot,
  TestStatus,
} from "./types";

const DEFAULT_FOLDER = "rca-report";
/** Text attachments larger than this on disk are not inlined at all. */
const MAX_TEXT_SOURCE_BYTES = 1024 * 1024;

type Attachment = TestResult["attachments"][number];

export default class RcaReporter implements Reporter {
  private readonly outputFolder: string;
  private readonly open: NonNullable<RcaReporterOptions["open"]>;
  private readonly title: string;
  private startedAt = Date.now();
  private config?: FullConfig;
  private readonly tests = new Map<string, TestSnapshot>();

  constructor(options: RcaReporterOptions = {}) {
    // RCA_OUTPUT_FOLDER (e.g. heal validation runs, where `--reporter` can't pass options): write there, never open.
    const override = process.env.RCA_OUTPUT_FOLDER?.trim();
    this.outputFolder = override || options.outputFolder || DEFAULT_FOLDER;
    this.open = override ? "never" : options.open ?? "on-failure";
    this.title = options.title ?? "Root cause report";
  }

  printsToStdio(): boolean {
    return false;
  }

  onBegin(config: FullConfig, _suite: Suite): void {
    this.config = config;
    this.startedAt = Date.now();
  }

  async onTestEnd(test: TestCase, result: TestResult): Promise<void> {
    const id = test.id;
    const existing = this.tests.get(id);
    const attempt = await this.toAttempt(test, result);

    if (existing) {
      existing.attempts.push(attempt);
      existing.status = attempt.status;
      existing.durationMs += attempt.durationMs;
      existing.flaky = isFlaky(existing.attempts, test.outcome());
      existing.rootCause = rootCauseFor(existing);
      await this.dropScreenshotsIfApi(existing);
      return;
    }

    const snapshot: TestSnapshot = {
      id,
      title: test.title,
      titlePath: test.titlePath(),
      file: relativeFile(test.location.file),
      line: test.location.line,
      column: test.location.column,
      project: test.parent.project()?.name ?? "default",
      tags: test.tags ?? [],
      timeoutMs: test.timeout,
      expectedStatus: test.expectedStatus,
      status: attempt.status,
      flaky: test.outcome() === "flaky",
      durationMs: attempt.durationMs,
      attempts: [attempt],
      healed: test.annotations?.some((annotation) => annotation.type === "healed") || undefined,
    };
    snapshot.rootCause = rootCauseFor(snapshot);
    this.tests.set(id, snapshot);
    await this.dropScreenshotsIfApi(existing ?? snapshot);
  }

  private async toAttempt(test: TestCase, result: TestResult): Promise<AttemptSnapshot> {
    const errors = uniqueErrors([result.error, ...result.errors]);
    const error = errors[0];
    return {
      retry: result.retry,
      status: result.status as TestStatus,
      durationMs: result.duration,
      startTime: new Date(result.startTime).toISOString(),
      errorMessage: stripAnsi(errors.map((item) => item.message).filter(Boolean).join("\n\n")) || undefined,
      errorStack: stripAnsi(errors.map((item) => item.stack).filter(Boolean).join("\n")) || undefined,
      errorSnippet: stripAnsi(errors.map((item) => errorSnippet(item)).filter(Boolean).join("\n")) || undefined,
      errorLocation: error?.location
        ? `${relativeFile(error.location.file)}:${error.location.line}:${error.location.column}`
        : undefined,
      steps: flattenSteps(result.steps, new Date(result.startTime).getTime()),
      stdout: readStdio(result.stdout),
      stderr: readStdio(result.stderr),
      attachments: await this.copyAttachments(test, result),
      textAttachments: await readTextAttachments(result.attachments),
    };
  }

  private async dropScreenshotsIfApi(test: TestSnapshot): Promise<void> {
    if (test.rootCause?.category !== "api") return;
    const folder = path.resolve(this.outputFolder);
    for (const attempt of test.attempts) {
      const kept: AttachmentSnapshot[] = [];
      for (const attachment of attempt.attachments) {
        if (attachment.kind !== "screenshot") {
          kept.push(attachment);
          continue;
        }
        try {
          await unlink(path.join(folder, attachment.src));
        } catch {
          // File may never have been copied.
        }
      }
      attempt.attachments = kept;
    }
  }

  private async copyAttachments(test: TestCase, result: TestResult): Promise<AttachmentSnapshot[]> {
    const folder = path.join(path.resolve(this.outputFolder), "attachments");
    await mkdir(folder, { recursive: true });
    const copied: AttachmentSnapshot[] = [];
    let index = 0;
    const skipScreenshot = isLikelyApiFailure(result);

    for (const attachment of result.attachments) {
      const kind = attachmentKind(attachment);
      if (skipScreenshot && kind === "screenshot") continue;
      const ext = extensionFor(attachment);
      const fileName = `${safeName(test.id)}-r${result.retry}-${index}-${safeName(attachment.name)}${ext}`;
      const dest = path.join(folder, fileName);
      try {
        if (attachment.path) {
          await copyFile(attachment.path, dest);
        } else if (attachment.body) {
          await writeFile(dest, attachment.body);
        } else {
          continue;
        }
        copied.push({
          name: attachment.name,
          contentType: attachment.contentType,
          kind,
          src: `attachments/${fileName}`,
        });
        index += 1;
      } catch (error) {
        console.error(`RCA reporter could not copy attachment ${attachment.name}`);
        console.error(error);
      }
    }
    return copied;
  }

  async onEnd(result: FullResult): Promise<void> {
    try {
      await this.writeReport(result);
    } catch (error) {
      console.error("RCA reporter failed to write the report.");
      console.error(error);
    }
  }

  private async writeReport(result: FullResult): Promise<void> {
    const tests = [...this.tests.values()].sort(sortTests);
    for (const test of tests) {
      test.flaky = isFlaky(test.attempts, test.flaky ? "flaky" : undefined);
      test.rootCause = rootCauseFor(test);
      await this.dropScreenshotsIfApi(test);
    }

    const totals = {
      tests: tests.length,
      passed: tests.filter((test) => test.status === "passed" && !test.flaky).length,
      failed: tests.filter((test) => test.status === "failed").length,
      flaky: tests.filter((test) => test.flaky).length,
      skipped: tests.filter((test) => test.status === "skipped").length,
      timedOut: tests.filter((test) => test.status === "timedOut").length,
      interrupted: tests.filter((test) => test.status === "interrupted").length,
    };

    const payload: ReportPayload = {
      title: this.title,
      generatedAt: new Date().toISOString(),
      durationMs: result.duration ?? Date.now() - this.startedAt,
      status: result.status,
      workers: this.config?.workers,
      baseURL: this.config?.projects[0]?.use?.baseURL as string | undefined,
      totals,
      clusters: clusterFailures(tests),
      tests,
      meta: runMeta(),
    };
    const { issues, rawDiagnostics } = groupIssues(tests);
    payload.issues = issues;
    payload.rawDiagnostics = rawDiagnostics;

    const folder = path.resolve(this.outputFolder);
    await mkdir(folder, { recursive: true });
    const historyFile = path.join(folder, "history.json");
    const history = appendHistory(readHistory(historyFile), historyEntry(payload));
    await writeFile(path.join(folder, "data.json"), JSON.stringify(payload, null, 2), "utf8");
    await writeFile(historyFile, JSON.stringify(history), "utf8");
    await writeFile(path.join(folder, "index.html"), renderReport(payload, { history }), "utf8");
    const markdown = renderMarkdown(payload, { reportUrl: process.env.RCA_REPORT_URL || undefined });
    await writeFile(path.join(folder, "summary.md"), markdown, "utf8");
    // GitHub Actions: show the summary on the run page. Other CI systems can use summary.md.
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, "utf8");

    const reportPath = path.join(folder, "index.html");
    printRcaSummary(payload.clusters, totals.tests);
    console.log(`RCA report: ${reportPath}`);
    console.log(`Open with: npx playwright show-report ${path.basename(folder)}`);

    const shouldOpen =
      this.open === "always" ||
      (this.open === "on-failure" && (result.status !== "passed" || totals.failed > 0 || totals.timedOut > 0));
    if (shouldOpen && !process.env.CI) {
      spawnShowReport(folder);
    }
  }
}

function rootCauseFor(test: TestSnapshot) {
  const failedAttempt = [...test.attempts]
    .reverse()
    .find((attempt) => attempt.status === "failed" || attempt.status === "timedOut");
  return failedAttempt ? analyzeFailure(test, failedAttempt) : undefined;
}

function isFlaky(attempts: AttemptSnapshot[], outcome?: string): boolean {
  if (outcome === "flaky") return true;
  const statuses = new Set(attempts.map((attempt) => attempt.status));
  return statuses.has("passed") && (statuses.has("failed") || statuses.has("timedOut"));
}

function uniqueErrors(errors: Array<TestError | undefined>): TestError[] {
  const seen = new Set<string>();
  const unique: TestError[] = [];
  for (const error of errors) {
    if (!error) continue;
    const key = `${error.message ?? ""}\n${error.stack ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(error);
  }
  return unique;
}

function isLikelyApiFailure(result: TestResult): boolean {
  const blob = uniqueErrors([result.error, ...result.errors])
    .map((error) => `${error.message ?? ""}\n${error.stack ?? ""}\n${error.snippet ?? ""}`)
    .join("\n");
  return /apiPages[/\\]|[/\\]api[/\\]|api-client|ApiComponent|expectOk/i.test(blob)
    || /\bfailed: HTTP [1-5]\d{2}\b/i.test(blob);
}

function attachmentKind(attachment: Attachment): AttachmentKind {
  const name = attachment.name.toLowerCase();
  const type = attachment.contentType.toLowerCase();
  if (type.startsWith("image/") || name.includes("screenshot")) return "screenshot";
  if (name.includes("trace") || type.includes("zip") && name === "trace") return "trace";
  if (type.startsWith("video/") || name.includes("video")) return "video";
  return "other";
}

function extensionFor(attachment: Attachment): string {
  if (attachment.path) {
    const ext = path.extname(attachment.path);
    if (ext) return ext;
  }
  if (attachment.contentType.includes("png")) return ".png";
  if (attachment.contentType.includes("jpeg") || attachment.contentType.includes("jpg")) return ".jpg";
  if (attachment.contentType.includes("webm")) return ".webm";
  if (attachment.contentType.includes("zip") || attachment.name.toLowerCase().includes("trace")) return ".zip";
  if (attachment.contentType.includes("markdown") || attachment.name.endsWith(".md")) return ".md";
  return "";
}

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 80) || "file";
}

function stripAnsi(value?: string): string | undefined {
  if (!value) return undefined;
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

function errorSnippet(error?: TestError): string | undefined {
  const snippet = error?.snippet;
  return typeof snippet === "string" ? snippet : undefined;
}

function flattenSteps(steps: TestStep[], startedAt: number, depth = 0, acc: StepSnapshot[] = []): StepSnapshot[] {
  for (const step of steps) {
    const start = step.startTime ? new Date(step.startTime).getTime() : NaN;
    acc.push({
      title: step.title,
      category: step.category,
      durationMs: step.duration,
      error: stripAnsi(step.error?.message),
      offsetMs: Number.isFinite(start) && Number.isFinite(startedAt) ? Math.max(0, start - startedAt) : undefined,
      depth,
    });
    if (step.steps?.length) flattenSteps(step.steps, startedAt, depth + 1, acc);
  }
  return acc;
}

function textAttachmentKind(attachment: Attachment): TextAttachmentKind | undefined {
  const type = attachment.contentType.toLowerCase();
  const name = attachment.name.toLowerCase();
  const isText = type.startsWith("text/") || type.includes("json") || type.includes("xml") || type.includes("yaml") || type.includes("markdown");
  if (!isText) return undefined;
  if (/request|payload/.test(name)) return "request";
  if (/response|body/.test(name)) return "response";
  if (/error-context|aria|snapshot|dom/.test(name)) return "dom";
  return "other";
}

/** Small text attachments (API payloads, error context) inlined into the report: redacted, at most 8 KB each. */
async function readTextAttachments(attachments: Attachment[]): Promise<TextAttachment[] | undefined> {
  const texts: TextAttachment[] = [];
  for (const attachment of attachments) {
    const kind = textAttachmentKind(attachment);
    if (!kind) continue;
    try {
      let raw: string | undefined;
      if (attachment.body) raw = Buffer.from(attachment.body).toString("utf8");
      else if (attachment.path && (await stat(attachment.path)).size <= MAX_TEXT_SOURCE_BYTES) raw = await readFile(attachment.path, "utf8");
      if (!raw?.trim()) continue;
      const { text, truncated } = truncate(redact(stripAnsi(raw) ?? ""));
      texts.push({ name: attachment.name, contentType: attachment.contentType, kind, text, truncated });
    } catch {
      // A missing or unreadable attachment is not worth failing the report over.
    }
  }
  return texts.length ? texts : undefined;
}

/** Run number, branch and commit from CI variables (GitHub Actions or the generic RCA_* overrides). */
function runMeta(): RunMeta | undefined {
  const env = process.env;
  const meta: RunMeta = {
    runId: env.RCA_RUN_ID || env.GITHUB_RUN_NUMBER || undefined,
    branch: env.RCA_BRANCH || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || undefined,
    commit: env.RCA_COMMIT || env.GITHUB_SHA || undefined,
  };
  return Object.values(meta).some(Boolean) ? meta : undefined;
}

function readStdio(chunks: Array<string | Buffer>): string | undefined {
  if (!chunks?.length) return undefined;
  const text = chunks
    .map((chunk) => (typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")))
    .join("")
    .trim();
  return text ? text.slice(-4000) : undefined;
}

function relativeFile(file: string): string {
  return path.relative(process.cwd(), file) || file;
}

function sortTests(a: TestSnapshot, b: TestSnapshot): number {
  const rank = (status: TestStatus, flaky: boolean) => {
    if (status === "failed" || status === "timedOut") return 0;
    if (flaky) return 1;
    if (status === "interrupted") return 2;
    if (status === "skipped") return 3;
    return 4;
  };
  return rank(a.status, a.flaky) - rank(b.status, b.flaky) || a.title.localeCompare(b.title);
}

function printRcaSummary(
  clusters: ReportPayload["clusters"],
  testCount: number,
): void {
  if (!clusters.length) {
    console.log(`RCA: ${testCount} tests, no failure clusters.`);
    return;
  }
  console.log(`RCA: ${clusters.length} root cause${clusters.length === 1 ? "" : "s"}`);
  for (const cluster of clusters) {
    console.log(
      `  • [${cluster.layer}] ${cluster.title} (${cluster.count}) — ${cluster.summary}`,
    );
  }
}

function spawnShowReport(folder: string): void {
  const child = spawn("npx", ["playwright", "show-report", folder], {
    stdio: "ignore",
    detached: true,
    shell: process.platform === "win32",
  });
  child.unref();
}
