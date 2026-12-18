/**
 * Safe server logging (MEM-SEC). Log lines must never contain an email address, phone number,
 * token, secret or a request body (RA 10173). Use logError() instead of passing an error object or
 * an error message to console.* yourself: Postgres and Supabase messages can quote the value that
 * failed (for example "Key (email)=(ana@example.com) already exists").
 *
 * logError() prints the context, the error code and name, and a redacted, shortened message.
 * src/lib/log.test.ts also scans the source so new console.* calls stay safe.
 */

const MAX_MESSAGE_LENGTH = 200;

const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const REDACTIONS: readonly [RegExp, string][] = [
  // JSON Web Tokens (access tokens, signed URLs' tokens).
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, "[token]"],
  // "Bearer xyz", "token=xyz", "apikey: xyz", "secret=xyz", "password=xyz", "code=123456".
  [/\b(bearer)\s+[^\s,;]+/gi, "$1 [token]"],
  [/\b(token|access_token|refresh_token|apikey|api_key|secret|password|code)(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, "$1$2[redacted]"],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // Long hex or base64-ish strings (keys, hashes, one-time secrets).
  [/[A-Za-z0-9+/_-]{32,}={0,2}/g, "[secret]"],
  // Phone numbers: +63 917 123 4567, 0917-123-4567, (02) 8123 4567, or any run of 7+ digits.
  [/\+?\(?\d[\d\s().-]{6,}\d/g, "[number]"],
];

/** The text with emails, phone numbers, tokens and secrets replaced, at most 200 characters. */
export function redact(text: string): string {
  // Record ids (UUIDs) are not personal data and help debugging: set them aside so the number
  // and secret patterns below leave them alone.
  const ids: string[] = [];
  let out = text.replace(UUID_PATTERN, (id) => `\u0000${ids.push(id) - 1}\u0000`);
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => ids[Number(i)] ?? "");
  return out.length > MAX_MESSAGE_LENGTH ? `${out.slice(0, MAX_MESSAGE_LENGTH)}…` : out;
}

export type SafeErrorDetails = { code?: string; name?: string; message?: string };

/** Only the parts of an error that are safe to log: code, name and a redacted message. */
export function safeErrorDetails(error: unknown): SafeErrorDetails {
  if (error === null || error === undefined) return {};
  if (typeof error === "string") return { message: redact(error) };
  if (typeof error !== "object") return {};
  const e = error as { code?: unknown; name?: unknown; message?: unknown };
  const details: SafeErrorDetails = {};
  if (typeof e.code === "string" || typeof e.code === "number") details.code = redact(String(e.code));
  if (typeof e.name === "string" && e.name !== "Error") details.name = redact(e.name);
  if (typeof e.message === "string" && e.message) details.message = redact(e.message);
  return details;
}

/** Logs a server error without personal data: `context` must be a fixed string, not user input. */
export function logError(context: string, error?: unknown): void {
  console.error(context, safeErrorDetails(error));
}

/** Same as logError() at warning level. */
export function logWarn(context: string, error?: unknown): void {
  console.warn(context, safeErrorDetails(error));
}
