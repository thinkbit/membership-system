import { createHash } from "node:crypto";

/**
 * Per-visitor rate limit for the public verify page (MEM-08-3). The page sends a client key with
 * every lookup; membership.verify_member() counts lookups per key in Postgres (so the limit holds
 * across serverless instances) and refuses the 31st within 10 minutes with error VR001.
 *
 * The key is a SHA-256 of the visitor's IP address: the database never sees or stores a raw IP
 * (RA 10173 data minimisation), and counters are deleted after an hour.
 */

/** Lookups allowed per visitor per window. Must match v_limit in verify_member(). */
export const VERIFY_LOOKUP_LIMIT = 30;
/** Window length in minutes. Must match v_window in verify_member(). */
export const VERIFY_WINDOW_MINUTES = 10;
/** Postgres error code raised by verify_member() when the limit is reached. */
export const VERIFY_RATE_LIMITED_CODE = "VR001";

type HeaderReader = { get(name: string): string | null };

const IP_PATTERN = /^[0-9A-Fa-f:.]{2,45}$/;

function cleanIp(value: string | null | undefined): string | null {
  const ip = value?.trim();
  return ip && IP_PATTERN.test(ip) ? ip.toLowerCase() : null;
}

/**
 * The visitor's IP address from the request headers. Netlify (our host) sets
 * x-nf-client-connection-ip itself, so it is preferred; otherwise the first x-forwarded-for entry
 * (added by the proxy in front of the app), then x-real-ip. Values that are not an IP address are
 * ignored. Returns "unknown" when there is none: those requests then share one counter.
 */
export function clientIp(headers: HeaderReader): string {
  return (
    cleanIp(headers.get("x-nf-client-connection-ip")) ??
    cleanIp(headers.get("x-forwarded-for")?.split(",")[0]) ??
    cleanIp(headers.get("x-real-ip")) ??
    "unknown"
  );
}

/** Lowercase hex SHA-256 of the IP, the format verify_member() requires. */
export function verifyClientKey(ip: string): string {
  return createHash("sha256").update(`membership-verify:${ip}`).digest("hex");
}
