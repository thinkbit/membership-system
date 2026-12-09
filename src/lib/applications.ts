import { cache } from "react";

import { toJoinFormField, type JoinFormField } from "@/lib/domain/application";
import { createClient } from "@/lib/supabase/server";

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
 * are left out: the join form does not take uploads yet. Throws JoinFormLoadError on failure.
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
