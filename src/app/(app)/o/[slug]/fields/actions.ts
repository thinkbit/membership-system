"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { getOrgCustomFields, type CustomField } from "@/lib/custom-fields";
import {
  canManageCustomFields,
  FILE_TYPE_LOCKED_MESSAGE,
  findFieldWithLabel,
  GOVERNMENT_ID_LABEL_MESSAGE,
  labelTakenMessage,
  MAX_CUSTOM_FIELDS,
  MAX_FILE_FIELDS,
  parseCustomFieldInput,
  TOO_MANY_FIELDS_MESSAGE,
  TOO_MANY_FILE_FIELDS_MESSAGE,
  type CustomFieldFieldErrors,
  type CustomFieldInput,
} from "@/lib/domain/custom-field";
import { moveLevelId } from "@/lib/domain/membership-level";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export type CustomFieldFormValues = {
  label: string;
  fieldType: string;
  required: boolean;
  /** Choice options, one per line. */
  options: string;
};

export type CustomFieldFormState = {
  errors?: CustomFieldFieldErrors;
  message?: string;
  values?: CustomFieldFormValues;
};

export type DeleteCustomFieldState = { message?: string };

const MISSING_MESSAGE = "That field no longer exists.";
const LOAD_FAILED_MESSAGE = "We could not check the existing fields. Please try again.";
const SAVE_FAILED_MESSAGE = "We could not save the field. Please try again.";

/*
 * Server actions are public POST endpoints, and arguments passed with .bind() on the client are
 * sent back by the browser, so every argument is untrusted: check its type here, never in the UI.
 */
const slugArgSchema = z.string();
const fieldIdSchema = z.uuid();
const directionSchema = z.enum(["up", "down"]);

/**
 * Resolves the org and checks the caller is an owner or admin of it. Runs first in every action.
 * Signed-out callers go to /login; everyone else who is not an owner or admin of this org
 * (treasurer, member, platform admin, outsider, unknown slug) gets HTTP 403 from forbidden(), and
 * nothing is written. RLS (custom_fields_*_managers) is the backstop. The org id always comes from
 * this lookup, never from the request.
 */
async function requireFieldManager(slug: unknown): Promise<OrgSummary> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canManageCustomFields(org.access)) forbidden();
  return org;
}

async function loadFields(orgId: string): Promise<CustomField[] | null> {
  try {
    return await getOrgCustomFields(orgId);
  } catch {
    return null;
  }
}

function readValues(formData: FormData): CustomFieldFormValues {
  return {
    label: formData.get("label")?.toString() ?? "",
    fieldType: formData.get("fieldType")?.toString() ?? "",
    required: formData.get("required") === "on",
    options: formData.get("options")?.toString() ?? "",
  };
}

function revalidateFieldPages(slug: string) {
  revalidatePath(`/o/${slug}/fields`);
  revalidatePath(`/o/${slug}/join`);
  revalidatePath(`/o/${slug}/applications`);
}

/** Best effort: a failed audit write must not undo a saved field, but it is logged on the server. */
async function audit(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  action: string,
  targetId: string,
  before: Json | null,
  after: Json | null,
) {
  const { error } = await supabase.rpc("log_audit", {
    org_id: orgId,
    action,
    target_table: "custom_fields",
    target_id: targetId,
    before,
    after,
  });
  if (error) console.error(`audit ${action} failed`, error.code);
}

function snapshot(field: CustomField | CustomFieldInput): Json {
  return { label: field.label, field_type: field.field_type, required: field.required, options: field.options };
}

/** Field errors for the database's own refusals (trigger custom_fields_validate, unique label). */
function databaseErrors(code: string | undefined, label: string): CustomFieldFieldErrors | null {
  switch (code) {
    case "23505":
      return { label: labelTakenMessage(label) };
    case "CF001":
      return { label: GOVERNMENT_ID_LABEL_MESSAGE };
    case "CF002":
    case "23514":
      return { options: "Check the options: add 1 to 50 different options, one per line." };
    case "CF003":
      return { fieldType: TOO_MANY_FILE_FIELDS_MESSAGE };
    case "CF004":
      return { fieldType: FILE_TYPE_LOCKED_MESSAGE };
    default:
      return null;
  }
}

/**
 * Creates (fieldId = null) or updates a custom field of the join form. Validates every value on
 * the server: the label must be unique in the org (any case) and must not ask for a government
 * ID, a choice field needs at least one option, an org has at most 30 fields and 2 file fields,
 * and a file field keeps its type. Then returns to the field list.
 */
export async function saveCustomField(
  slug: string,
  fieldId: string | null,
  _prev: CustomFieldFormState,
  formData: FormData,
): Promise<CustomFieldFormState> {
  const org = await requireFieldManager(slug);
  if (!(formData instanceof FormData)) return { message: "That request was not valid. Reload the page and try again." };
  const values = readValues(formData);
  if (fieldId !== null && !fieldIdSchema.safeParse(fieldId).success) return { message: MISSING_MESSAGE, values };

  const parsed = parseCustomFieldInput({
    label: values.label,
    fieldType: values.fieldType,
    required: formData.get("required") ?? undefined,
    options: values.options,
  });
  if (!parsed.ok) return { errors: parsed.errors, values };
  const input = parsed.data;

  const fields = await loadFields(org.id);
  if (!fields) return { message: LOAD_FAILED_MESSAGE, values };

  const before = fieldId === null ? null : fields.find((field) => field.id === fieldId);
  if (before === undefined) return { message: MISSING_MESSAGE, values };

  const errors: CustomFieldFieldErrors = {};
  if (findFieldWithLabel(fields, input.label, fieldId)) errors.label = labelTakenMessage(input.label);
  if (before === null) {
    if (fields.length >= MAX_CUSTOM_FIELDS) return { message: TOO_MANY_FIELDS_MESSAGE, values };
    const fileFields = fields.filter((field) => field.field_type === "file").length;
    if (input.field_type === "file" && fileFields >= MAX_FILE_FIELDS) errors.fieldType = TOO_MANY_FILE_FIELDS_MESSAGE;
  } else if ((before.field_type === "file") !== (input.field_type === "file")) {
    errors.fieldType = FILE_TYPE_LOCKED_MESSAGE;
  }
  if (Object.keys(errors).length > 0) return { errors, values };

  const supabase = await createClient();
  if (before === null) {
    // New fields go to the end of the join form; officers move them from there.
    const sortOrder = fields.reduce((max, field) => Math.max(max, field.sort_order), 0) + 1;
    const { data, error } = await supabase
      .from("custom_fields")
      .insert({ ...input, org_id: org.id, sort_order: sortOrder })
      .select("id")
      .single();
    if (error || !data) {
      const known = databaseErrors(error?.code, input.label);
      if (known) return { errors: known, values };
      console.error("create custom field failed", error?.code);
      return { message: SAVE_FAILED_MESSAGE, values };
    }
    await audit(supabase, org.id, "custom_field.create", data.id, null, snapshot(input));
  } else {
    const { data, error } = await supabase
      .from("custom_fields")
      .update(input)
      .eq("org_id", org.id)
      .eq("id", before.id)
      .select("id")
      .maybeSingle();
    // RLS filters a denied update to zero rows instead of raising an error.
    if (error || !data) {
      const known = databaseErrors(error?.code, input.label);
      if (known) return { errors: known, values };
      if (error) console.error("update custom field failed", error.code);
      return { message: SAVE_FAILED_MESSAGE, values };
    }
    await audit(supabase, org.id, "custom_field.update", before.id, snapshot(before), snapshot(input));
  }

  revalidateFieldPages(org.slug);
  redirect(`/o/${org.slug}/fields?saved=${before === null ? "created" : "updated"}`);
}

/**
 * Deletes a custom field. The join form stops asking it at once. Answers already given stay
 * saved with past applications and members (and uploaded files stay private in storage).
 */
export async function deleteCustomField(slug: string, fieldId: string): Promise<DeleteCustomFieldState> {
  const org = await requireFieldManager(slug);
  if (!fieldIdSchema.safeParse(fieldId).success) return { message: MISSING_MESSAGE };

  const fields = await loadFields(org.id);
  const before = fields?.find((field) => field.id === fieldId);
  if (!fields) return { message: LOAD_FAILED_MESSAGE };
  if (!before) return { message: MISSING_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custom_fields")
    .delete()
    .eq("org_id", org.id)
    .eq("id", fieldId)
    .select("id")
    .maybeSingle();
  if (error || !data) return { message: "We could not delete the field. Please try again." };
  await audit(supabase, org.id, "custom_field.delete", fieldId, snapshot(before), null);

  revalidateFieldPages(org.slug);
  redirect(`/o/${org.slug}/fields?saved=deleted`);
}

/** Moves a field one place up or down in the join form. The whole order is written by set_custom_field_order(). */
export async function moveCustomField(slug: string, fieldId: string, direction: string): Promise<void> {
  const org = await requireFieldManager(slug);
  const listPath = `/o/${org.slug}/fields`;
  const dir = directionSchema.safeParse(direction);
  if (!dir.success || !fieldIdSchema.safeParse(fieldId).success) redirect(`${listPath}?error=order`);

  const fields = await loadFields(org.id);
  if (!fields) redirect(`${listPath}?error=order`);

  const ids = fields.map((field) => field.id);
  // Same swap as the level order (a generic list move).
  const next = moveLevelId(ids, fieldId, dir.data);
  // Already first or last, or not a field of this org: nothing to write.
  if (!next) redirect(listPath);

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_custom_field_order", { org: org.id, field_ids: next });
  if (error) redirect(`${listPath}?error=order`);
  await audit(supabase, org.id, "custom_field.reorder", fieldId, { order: ids }, { order: next });

  revalidateFieldPages(org.slug);
  redirect(`${listPath}?saved=moved`);
}
