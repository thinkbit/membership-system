import { cache } from "react";

import { toJoinFormField, type JoinFormField } from "@/lib/domain/application";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@/lib/domain/application-review";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/types";

/** Thrown when the join form fields cannot be read (network or database error). */
export class JoinFormLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load the join form.");
    this.name = "JoinFormLoadError";
  }
}

/**
 * Custom fields an org shows on its public join form, in the officers' order. Field definitions
 * (labels and options, no member data) are readable by anonymous visitors under RLS. File fields
 * are included (MEM-04-5); a field whose label asks for a government ID is left out (see
 * toJoinFormField). Throws JoinFormLoadError on failure.
 */
export const getJoinFormFields = cache(async (orgId: string): Promise<JoinFormField[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custom_fields")
    .select("id, label, field_type, options, required")
    .eq("org_id", orgId)
    .order("sort_order")
    .order("label");
  if (error) throw new JoinFormLoadError(error.code);
  return (data ?? []).map(toJoinFormField).filter((field): field is JoinFormField => field !== null);
});

export type ApplicationRow = Pick<
  Tables<"applications">,
  | "id"
  | "applicant_name"
  | "applicant_email"
  | "level_id"
  | "answers"
  | "status"
  | "notes"
  | "member_id"
  | "consent_at"
  | "auto_approve_error"
  | "decided_at"
  | "created_at"
>;

/** Thrown when the review queue cannot be read. The page shows its error state. */
export class ApplicationsLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load applications.");
    this.name = "ApplicationsLoadError";
  }
}

/** Most rows the queue page shows at once. */
export const APPLICATION_PAGE_SIZE = 100;

/**
 * Applications of one org with the given status, for the review queue. Submitted ones come oldest
 * first (first come, first served); decided ones newest decision first. RLS limits rows to owners,
 * admins and platform admins. Throws ApplicationsLoadError on failure.
 */
export async function getApplications(orgId: string, status: ApplicationStatus): Promise<ApplicationRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from("applications")
    .select("id, applicant_name, applicant_email, level_id, answers, status, notes, member_id, consent_at, auto_approve_error, decided_at, created_at")
    .eq("org_id", orgId)
    .eq("status", status);
  query =
    status === "submitted"
      ? query.order("created_at", { ascending: true })
      : query.order("decided_at", { ascending: false });
  const { data, error } = await query.limit(APPLICATION_PAGE_SIZE);
  if (error) throw new ApplicationsLoadError(error.code);
  return data ?? [];
}

/** How many applications of the org have each status (one head-only count each). */
export async function getApplicationCounts(orgId: string): Promise<Record<ApplicationStatus, number>> {
  const supabase = await createClient();
  const results = await Promise.all(
    APPLICATION_STATUSES.map(async (status) => {
      const { count, error } = await supabase
        .from("applications")
        .select("id", { count: "exact", head: true })
        .eq("org_id", orgId)
        .eq("status", status);
      if (error) throw new ApplicationsLoadError(error.code);
      return [status, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(results) as Record<ApplicationStatus, number>;
}

/** Labels and types of every custom field of the org (file fields included), for showing answers. */
export async function getCustomFieldLabels(orgId: string): Promise<{ id: string; label: string; field_type: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custom_fields")
    .select("id, label, field_type")
    .eq("org_id", orgId)
    .order("sort_order")
    .order("label");
  if (error) throw new ApplicationsLoadError(error.code);
  return data ?? [];
}
