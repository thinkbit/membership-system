import { cache } from "react";

import { readOptions, type CustomFieldType } from "@/lib/domain/custom-field";
import { createClient } from "@/lib/supabase/server";

/** A custom field of an org as the builder shows it. */
export type CustomField = {
  id: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  required: boolean;
  sort_order: number;
};

/** Thrown when an org's custom fields cannot be read. The builder shows its error page. */
export class CustomFieldsLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load the custom fields.");
    this.name = "CustomFieldsLoadError";
  }
}

const COLUMNS = "id, label, field_type, options, required, sort_order";

/** Every custom field of the org in join form order. Throws CustomFieldsLoadError on failure. */
export const getOrgCustomFields = cache(async (orgId: string): Promise<CustomField[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custom_fields")
    .select(COLUMNS)
    .eq("org_id", orgId)
    .order("sort_order")
    .order("label");
  if (error) throw new CustomFieldsLoadError(error.code);
  return (data ?? []).map((row) => ({ ...row, options: readOptions(row.options) }));
});

/** One custom field of the org, or null when it does not exist there. */
export async function getOrgCustomField(orgId: string, fieldId: string): Promise<CustomField | null> {
  const fields = await getOrgCustomFields(orgId);
  return fields.find((field) => field.id === fieldId) ?? null;
}
