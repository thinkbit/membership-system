import { createHash, timingSafeEqual } from "node:crypto";

import { z } from "zod";

/**
 * The scheduled renewal job route (MEM-07-3): POST /api/jobs/renewals runs membership.run_renewals()
 * for every org, for an external scheduler where pg_cron is not used. Pure helpers, tested in
 * renewals-job.test.ts; the route is src/app/api/jobs/renewals/route.ts.
 */

/** A shorter configured secret is treated as missing: the route then refuses every call. */
export const RENEWALS_JOB_SECRET_MIN_LENGTH = 32;

/** Largest request body the route reads (it only ever needs `{"run_on":"YYYY-MM-DD"}`). */
export const RENEWALS_JOB_MAX_BODY_BYTES = 1024;

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * True only when `authorization` is exactly `Bearer <secret>` and the server has a secret of at
 * least RENEWALS_JOB_SECRET_MIN_LENGTH characters. Compares SHA-256 digests in constant time, so
 * neither the secret's length nor its content leaks through timing.
 */
export function isAuthorizedJobCall(authorization: string | null | undefined, secret: string): boolean {
  if (secret.length < RENEWALS_JOB_SECRET_MIN_LENGTH) return false;
  const match = /^Bearer ([^\s]+)$/.exec(authorization ?? "");
  if (!match) return false;
  return timingSafeEqual(digest(match[1]), digest(secret));
}

const jobInputSchema = z.strictObject({ run_on: z.iso.date().optional() });

export type RenewalsJobInput = { runOn: string | null };

/**
 * Validates the optional JSON body. An empty body runs the job for today in Manila (the database
 * decides). `run_on` (a fake date for tests) is accepted only when `allowRunDate` is true, which the
 * route sets outside production builds; anything else is refused.
 */
export function parseRenewalsJobInput(
  rawBody: string,
  { allowRunDate }: { allowRunDate: boolean },
): RenewalsJobInput | null {
  if (rawBody.length > RENEWALS_JOB_MAX_BODY_BYTES) return null;
  if (rawBody.trim() === "") return { runOn: null };
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = jobInputSchema.safeParse(json);
  if (!parsed.success) return null;
  if (parsed.data.run_on && !allowRunDate) return null;
  return { runOn: parsed.data.run_on ?? null };
}

const totalsSchema = z.object({
  run_on: z.string(),
  organizations: z.number().int().nonnegative(),
  failed_organizations: z.number().int().nonnegative(),
  invoices_created: z.number().int().nonnegative(),
  reminders_queued: z.number().int().nonnegative(),
  moved_to_grace: z.number().int().nonnegative().default(0),
  lapsed: z.number().int().nonnegative().default(0),
  failures: z.number().int().nonnegative(),
});

/** The totals run_renewals() returns: counts only, never member data. */
export type RenewalsJobTotals = z.infer<typeof totalsSchema>;

export function parseRenewalsJobTotals(data: unknown): RenewalsJobTotals | null {
  const parsed = totalsSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
