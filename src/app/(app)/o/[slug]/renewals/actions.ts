"use server";

import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { formatMemberDate } from "@/lib/domain/member-list";
import {
  canRunRenewals,
  parseRenewalRunResult,
  renewalRunErrorMessage,
  runSummary,
} from "@/lib/domain/renewals";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type RunRenewalsState = { ok?: boolean; message?: string };

/*
 * Server actions are public POST endpoints and arguments bound with .bind() come back from the
 * browser, so the slug is untrusted and checked here. The form sends no other input: the org id
 * comes from the slug lookup and the run day is always today in Manila (set by the database).
 */
const slugArgSchema = z.string();

/**
 * Runs today's renewal job for one org now (owners, admins and treasurers). Same work as the daily
 * job and safe to repeat: membership.run_org_renewals() checks the role again, creates only missing
 * renewal invoices and reminders, and records the run.
 */
export async function runRenewalsNow(slug: unknown): Promise<RunRenewalsState> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canRunRenewals(org.access)) forbidden();

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("run_org_renewals", { org: org.id });
  if (error) {
    if (error.code !== "42501") console.error("run_org_renewals failed", error.code);
    return { ok: false, message: renewalRunErrorMessage(error) };
  }

  const result = parseRenewalRunResult(data);
  revalidatePath(`/o/${org.slug}/renewals`);
  if (!result) {
    console.error("run_org_renewals: unexpected result shape");
    return { ok: true, message: "Renewals ran. Reload the page to see the latest list." };
  }
  return { ok: true, message: runSummary(result, formatMemberDate) };
}
