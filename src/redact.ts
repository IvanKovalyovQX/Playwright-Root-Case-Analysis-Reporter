/**
 * Best-effort removal of credentials from text that goes into reports (API payloads, error context,
 * Markdown diff snippets). It catches the usual shapes: JSON keys, key=value pairs, auth headers and
 * bearer tokens. It is a safety net, not a guarantee: tests should not log real secrets.
 */

const SECRET_KEY = "[A-Za-z0-9_-]*(?:pass(?:word)?|passwd|pwd|token|secret|authorization|cookie|api[-_]?key|access[-_]?key|session[-_]?id|credential)[A-Za-z0-9_-]*"; // secrets-check: allow (key names to redact, not a secret)
const JSON_SECRET_RE = new RegExp(`("${SECRET_KEY}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, "gi");
const PAIR_SECRET_RE = new RegExp(`\\b(${SECRET_KEY})=([^&\\s"',;]+)`, "gi");
const HEADER_RE = /^(\s*(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)\s*:\s*).+$/gim;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

export const REDACTED = "[REDACTED]";

export function redact(text: string): string {
  return text
    .replace(JSON_SECRET_RE, `$1"${REDACTED}"`)
    .replace(PAIR_SECRET_RE, `$1=${REDACTED}`)
    .replace(HEADER_RE, `$1${REDACTED}`)
    .replace(BEARER_RE, `$1 ${REDACTED}`)
    .replace(JWT_RE, REDACTED);
}

export const MAX_PAYLOAD_BYTES = 8 * 1024;

/** Cut text to at most `max` UTF-8 bytes without splitting a character. */
export function truncate(text: string, max = MAX_PAYLOAD_BYTES): { text: string; truncated: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= max) return { text, truncated: false };
  let cut = bytes.subarray(0, max).toString("utf8");
  if (cut.endsWith("\uFFFD")) cut = cut.slice(0, -1);
  return { text: cut, truncated: true };
}
