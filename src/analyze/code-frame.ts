import * as fs from "node:fs";
import * as path from "node:path";
import type { CodeFrame } from "../types";

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;
const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_VALUE_CHARS = 4000;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** "tests/a.test.ts:12:5" → parts. The file part may itself contain ":" (Windows drive letters). */
export function parseLocation(location?: string): { file: string; line: number; column?: number } | undefined {
  const match = location?.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (!match || !match[1]) return undefined;
  return { file: match[1], line: Number(match[2]), column: match[3] ? Number(match[3]) : undefined };
}

export type CodeFrameOptions = {
  /** Directory the file path is relative to; files outside it are never read. */
  root?: string;
  /** Playwright's error snippet ("> 12 | code"), used when the file cannot be read (e.g. post-processing in CI). */
  snippet?: string;
  /** Set false to never touch the file system. */
  readSource?: boolean;
  context?: number;
};

/** ±3 lines around the failing line, from the source file or, failing that, from Playwright's snippet. */
export function readCodeFrame(file: string, line: number, options: CodeFrameOptions = {}): CodeFrame | undefined {
  const context = options.context ?? 3;
  if (line > 0 && options.readSource !== false) {
    const fromFile = frameFromFile(file, line, context, options.root ?? process.cwd());
    if (fromFile) return fromFile;
  }
  return options.snippet ? frameFromSnippet(options.snippet, line, context) : undefined;
}

function frameFromFile(file: string, line: number, context: number, root: string): CodeFrame | undefined {
  try {
    const rootDir = path.resolve(root);
    const absolute = path.resolve(rootDir, file);
    const relative = path.relative(rootDir, absolute);
    if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > MAX_SOURCE_BYTES) return undefined;
    const all = fs.readFileSync(absolute, "utf8").split(/\r?\n/);
    if (line > all.length) return undefined;
    const startLine = Math.max(1, line - context);
    const endLine = Math.min(all.length, line + context);
    return { startLine, failLine: line, lines: all.slice(startLine - 1, endLine) };
  } catch {
    return undefined;
  }
}

function frameFromSnippet(snippet: string, line: number, context: number): CodeFrame | undefined {
  const numbered: Array<{ no: number; text: string; marked: boolean }> = [];
  for (const raw of stripAnsi(snippet).split(/\r?\n/)) {
    const match = raw.match(/^\s*(>)?\s*(\d+)\s*\|\s?(.*)$/);
    if (match) numbered.push({ no: Number(match[2]), text: match[3], marked: Boolean(match[1]) });
  }
  if (!numbered.length) return undefined;
  const failLine = numbered.some((item) => item.no === line) ? line : numbered.find((item) => item.marked)?.no ?? numbered[0].no;
  const near = numbered.filter((item) => Math.abs(item.no - failLine) <= context);
  return { startLine: near[0].no, failLine, lines: near.map((item) => item.text) };
}

export type Diff = { expected?: string; actual?: string };

const LABEL_RE = /^\s*(Expected|Received)(?: [a-z]+)?:\s?(.*)$/i;
const STOP_RE = /^\s*(Call log:|Timeout:?|at |\d+ \||-\s+Expected\b|\+\s+Received\b)/;

/**
 * Structured expected / actual values from a Playwright error message (ANSI codes removed):
 * labelled values ("Expected: 400" / "Received: 500", multi-line objects included), `toEqual` diffs
 * ("- Expected" / "+ Received"), HTTP status messages and locator timeouts.
 */
export function extractDiff(message: string | undefined, locator?: string): Diff | undefined {
  if (!message) return undefined;
  const text = stripAnsi(message);
  const lines = text.split(/\r?\n/);
  const diff = unifiedDiff(lines) ?? labelled(lines) ?? httpStatus(text) ?? locatorTimeout(text, locator);
  if (!diff) return undefined;
  return { expected: clip(diff.expected), actual: clip(diff.actual) };
}

function clip(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.replace(/\s+$/, "");
  return trimmed.length > MAX_VALUE_CHARS ? `${trimmed.slice(0, MAX_VALUE_CHARS)}…` : trimmed;
}

function unifiedDiff(lines: string[]): Diff | undefined {
  const expectedHeader = lines.findIndex((line) => /^-\s+Expected\b/.test(line));
  const receivedHeader = lines.findIndex((line) => /^\+\s+Received\b/.test(line));
  if (expectedHeader < 0 || receivedHeader < 0) return undefined;
  const expected: string[] = [];
  const actual: string[] = [];
  for (const line of lines.slice(Math.max(expectedHeader, receivedHeader) + 1)) {
    if (/^\s*(Call log:|at )/.test(line)) break;
    if (line.startsWith("- ") || line === "-") expected.push(line.slice(2));
    else if (line.startsWith("+ ") || line === "+") actual.push(line.slice(2));
    else if (line.startsWith("  ")) {
      expected.push(line.slice(2));
      actual.push(line.slice(2));
    }
  }
  if (!expected.length && !actual.length) return undefined;
  return { expected: expected.join("\n").trim(), actual: actual.join("\n").trim() };
}

function labelled(lines: string[]): Diff | undefined {
  const values: Record<string, string[]> = {};
  let current: string[] | undefined;
  for (const line of lines) {
    const match = line.match(LABEL_RE);
    if (match) {
      const key = match[1].toLowerCase();
      if (values[key]) {
        current = undefined;
        continue;
      }
      current = values[key] = [match[2]];
      continue;
    }
    if (!current) continue;
    if (!line.trim() || STOP_RE.test(line)) {
      current = undefined;
      continue;
    }
    current.push(line);
  }
  if (!values.expected && !values.received) return undefined;
  return { expected: values.expected?.join("\n").trim(), actual: values.received?.join("\n").trim() };
}

function httpStatus(text: string): Diff | undefined {
  const pair = text.match(/expected\s+(?:status\s+)?([1-5]\d{2})\b[^\n]*?\b(?:got|received|but was|but got)\s+([1-5]\d{2})\b/i);
  if (pair) return { expected: pair[1], actual: pair[2] };
  const failed = text.match(/\bfailed: HTTP ([1-5]\d{2})\b/i);
  if (failed) return { expected: "2xx response", actual: `HTTP ${failed[1]}` };
  return undefined;
}

function locatorTimeout(text: string, locator?: string): Diff | undefined {
  const match = text.match(/\b(locator\.[a-zA-Z]+|page\.[a-zA-Z]+): Timeout (\d+)ms exceeded/);
  if (!match) return undefined;
  return {
    expected: `${locator ?? "the target element"} to be ready for ${match[1]} within ${match[2]}ms`,
    actual: `Timed out after ${match[2]}ms`,
  };
}
