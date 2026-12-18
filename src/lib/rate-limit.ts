import { createHmac } from "node:crypto";

import { getRateLimitSecret } from "@/lib/env";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import type { RateLimitAction } from "@/lib/supabase/types";
import { clientIp } from "@/lib/verify-rate-limit";

/**
 * Rate limits for sign-in and public forms (MEM-SEC): at most RATE_LIMIT_PER_MINUTE attempts per
 * visitor (IP address) per action per minute; the next one is refused with RATE_LIMITED_MESSAGE.
 *
 * The counter lives in Postgres (membership.hit_rate_limit), so the limit holds across serverless
 * instances. The database only sees an HMAC of the IP address (RA 10173 data minimisation), keyed
 * with RATE_LIMIT_SECRET so nobody can compute another visitor's key and lock them out.
 *
 * If the database cannot be reached, a per-instance in-memory counter with the same limit takes
 * over, so an outage never turns the limit off completely.
 */

/** Attempts allowed per visitor per action per minute. Must match hit_rate_limit(). */
export const RATE_LIMIT_PER_MINUTE = 10;

/** Shown when an attempt is refused. Says what happened and what to do. */
export const RATE_LIMITED_MESSAGE = "Too many attempts from your network. Wait a minute, then try again.";

const FALLBACK_SECRET = "membership-rate-limit";

type HeaderReader = { get(name: string): string | null };

/** Lowercase hex HMAC-SHA256 of action + IP, the key format hit_rate_limit() requires. */
export function rateLimitKey(action: RateLimitAction, ip: string, secret = getRateLimitSecret()): string {
  return createHmac("sha256", secret || FALLBACK_SECRET).update(`${action}:${ip}`).digest("hex");
}

// ---------------------------------------------------------------------------------------------
// In-memory fallback (one fixed one-minute window per key, per server instance)
// ---------------------------------------------------------------------------------------------
const MAX_FALLBACK_KEYS = 10_000;
const fallbackCounters = new Map<string, { windowStart: number; hits: number }>();

function windowStartOf(nowMs: number): number {
  return Math.floor(nowMs / 60_000) * 60_000;
}

/** Counts one attempt in memory; true while the attempt is within the limit. */
export function hitFallbackLimit(key: string, nowMs = Date.now()): boolean {
  const windowStart = windowStartOf(nowMs);
  const current = fallbackCounters.get(key);
  if (!current || current.windowStart !== windowStart) {
    if (fallbackCounters.size >= MAX_FALLBACK_KEYS) {
      for (const [k, v] of fallbackCounters) if (v.windowStart !== windowStart) fallbackCounters.delete(k);
      if (fallbackCounters.size >= MAX_FALLBACK_KEYS) fallbackCounters.clear();
    }
    fallbackCounters.set(key, { windowStart, hits: 1 });
    return true;
  }
  current.hits += 1;
  return current.hits <= RATE_LIMIT_PER_MINUTE;
}

/** Test helper: forgets every in-memory counter. */
export function resetFallbackLimits(): void {
  fallbackCounters.clear();
}

/**
 * Counts one attempt of `action` for the visitor who sent `headers`. Returns true when the
 * attempt may go ahead, false when it is over the limit (show RATE_LIMITED_MESSAGE).
 */
export async function checkRateLimit(action: RateLimitAction, headers: HeaderReader): Promise<boolean> {
  const key = rateLimitKey(action, clientIp(headers));
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("hit_rate_limit", { action, client_key: key });
    if (error || typeof data !== "boolean") {
      logError("hit_rate_limit failed", error);
      return hitFallbackLimit(key);
    }
    return data;
  } catch (error) {
    logError("hit_rate_limit failed", error);
    return hitFallbackLimit(key);
  }
}
