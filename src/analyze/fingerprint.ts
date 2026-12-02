import { createHash } from "node:crypto";

/** Deterministic 12-character uppercase hex hash (e.g. "EC6DA24C9E35") of the given parts. */
export function shortHash(...parts: string[]): string {
  return createHash("sha1").update(parts.join("\u0000")).digest("hex").slice(0, 12).toUpperCase();
}

/** Text with run-specific details (URLs, ids, numbers, timeouts) replaced, so the same failure hashes the same. */
export function normalizeSignature(text: string): string {
  return text
    .replace(/https?:\/\/[^\s'"]+/g, "<url>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b\d+ms\b/g, "<timeout>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180)
    .toLowerCase();
}
