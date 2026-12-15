import type { NextRequest } from "next/server";

import { getRenewalsJobSecret } from "@/lib/env";
import {
  isAuthorizedJobCall,
  parseRenewalsJobInput,
  parseRenewalsJobTotals,
  RENEWALS_JOB_MAX_BODY_BYTES,
} from "@/lib/renewals-job";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * POST /api/jobs/renewals (MEM-07-3): the daily renewal job for every org (grace / lapse, renewal
 * invoices, 30/7/0-day reminders), for a scheduler that cannot use pg_cron. Same work and same
 * idempotency as the pg_cron job: membership.run_renewals() handles each member in its own
 * sub-transaction, so one member's or one org's error is recorded and skipped.
 *
 * Callers send `Authorization: Bearer <RENEWALS_JOB_SECRET>`. Without the right secret the answer is
 * always 401 {"error":"unauthorized"}, with no hint about why. Responses carry counts only.
 * Optional body {"run_on":"YYYY-MM-DD"} (fake dates for tests) is refused in production builds.
 */

const NO_STORE = { "Cache-Control": "no-store" };

function reply(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  if (!isAuthorizedJobCall(request.headers.get("authorization"), getRenewalsJobSecret())) {
    return reply(401, { error: "unauthorized" });
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > RENEWALS_JOB_MAX_BODY_BYTES) {
    return reply(400, { error: "invalid_request" });
  }
  const input = parseRenewalsJobInput(await request.text(), {
    allowRunDate: process.env.NODE_ENV !== "production",
  });
  if (!input) return reply(400, { error: "invalid_request" });

  const supabase = createAdminClient();
  if (!supabase) {
    console.error("renewals job: SUPABASE_SERVICE_ROLE_KEY is not set");
    return reply(500, { error: "job_failed" });
  }

  const { data, error } = await supabase.rpc("run_renewals", input.runOn ? { run_on: input.runOn } : {});
  if (error) {
    console.error("renewals job: run_renewals failed", error.code);
    return reply(500, { error: "job_failed" });
  }

  const totals = parseRenewalsJobTotals(data);
  if (!totals) {
    console.error("renewals job: unexpected result shape");
    return reply(500, { error: "job_failed" });
  }
  if (totals.failures > 0 || totals.failed_organizations > 0) {
    // Which members failed (id + SQLSTATE) is in renewal_runs.failure_details; the next run retries them.
    console.warn(
      `renewals job for ${totals.run_on}: ${totals.failures} member(s) and ${totals.failed_organizations} org(s) failed; the others were processed`,
    );
  }
  return reply(200, { ok: true, ...totals });
}
