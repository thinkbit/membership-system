"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canEditMemberDetails,
  canEditMemberStatus,
  canImportMembers,
  invalidTransitionMessage,
  parseMemberDetails,
  parseMemberStatusChange,
  type DetailsFieldErrors,
  type StatusFieldErrors,
} from "@/lib/domain/member-edit";
import {
  buildImportReport,
  IMPORT_MAX_BYTES,
  parseImportDbResults,
  prepareMemberImport,
  type ImportReport,
} from "@/lib/domain/member-import";
import { getOrgLevels, type Level } from "@/lib/levels";
import { getMember, getOrgMemberEmailKeys } from "@/lib/members";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

/*
 * Member records write actions (MEM-05-2). Server actions are public POST endpoints and their
 * bound arguments come back from the browser, so every argument is checked here: the org comes
 * from the slug lookup (never from the request), the role is checked before anything is read or
 * written, and every form value goes through zod. RLS, the members_guard_update trigger and the
 * SECURITY DEFINER functions' own role checks are the backstop.
 */

const slugArgSchema = z.string().max(100);
const memberIdSchema = z.uuid();

const INVALID_REQUEST = "That request was not valid. Reload the page and try again.";
const MISSING_MEMBER = "That member no longer exists in this organization.";

async function requireOrgAccess(slug: unknown, allowed: (access: string) => boolean): Promise<OrgSummary> {
  await requireUser();
  const parsed = slugArgSchema.safeParse(slug);
  const org = parsed.success ? await getOrganizationBySlug(parsed.data) : null;
  if (!org || !allowed(org.access)) forbidden();
  return org;
}

function revalidateMemberPages(slug: string, memberId?: string) {
  revalidatePath(`/o/${slug}/members`);
  if (memberId) revalidatePath(`/o/${slug}/members/${memberId}`);
  revalidatePath(`/o/${slug}`);
}

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

// ---------------------------------------------------------------------------------------------
// Name, email, level, batch (owners and admins)
// ---------------------------------------------------------------------------------------------

export type DetailsFormValues = { full_name: string; email: string; level_id: string; batch: string };
export type DetailsFormState = { errors?: DetailsFieldErrors; message?: string; values?: DetailsFormValues };

export async function saveMemberDetails(
  slug: string,
  memberId: string,
  _prev: DetailsFormState,
  formData: FormData,
): Promise<DetailsFormState> {
  const org = await requireOrgAccess(slug, canEditMemberDetails);
  if (!(formData instanceof FormData)) return { message: INVALID_REQUEST };
  if (!memberIdSchema.safeParse(memberId).success) return { message: MISSING_MEMBER };

  const values: DetailsFormValues = {
    full_name: text(formData, "full_name"),
    email: text(formData, "email"),
    level_id: text(formData, "level_id"),
    batch: text(formData, "batch"),
  };
  const parsed = parseMemberDetails(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const member = await getMember(org.id, memberId);
  if (!member) return { message: MISSING_MEMBER, values };

  let levels: Level[];
  try {
    levels = await getOrgLevels(org.id);
  } catch {
    return { message: "We could not load the levels. Please try again.", values };
  }
  const level = levels.find((l) => l.id === parsed.data.level_id);
  if (!level) return { errors: { level_id: "Choose one of this organization's levels." }, values };
  if (!level.active && level.id !== member.level_id) {
    return { errors: { level_id: `The level "${level.name}" is archived. Choose another level.` }, values };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .update(parsed.data)
    .eq("org_id", org.id)
    .eq("id", member.id)
    .select("id")
    .maybeSingle();

  if (error?.code === "23505") {
    return { errors: { email: "Another member of this organization already uses this email address." }, values };
  }
  if (error && (error.code === "ML001" || error.code === "ML002")) {
    return { errors: { level_id: error.message }, values };
  }
  // RLS turns a refused update into zero rows instead of an error.
  if (error || !data) {
    if (error) console.error("saveMemberDetails failed", { code: error.code });
    return { message: "We could not save the changes. Please try again.", values };
  }
  // Audit row (member.update, changed columns only): written by the members_audit trigger.

  revalidateMemberPages(org.slug, member.id);
  redirect(`/o/${org.slug}/members/${member.id}?saved=details`);
}

// ---------------------------------------------------------------------------------------------
// Status and dates (owners, admins and treasurers)
// ---------------------------------------------------------------------------------------------

export type StatusFormValues = { status: string; reason: string; joined_on: string; expires_on: string };
export type StatusFormState = { errors?: StatusFieldErrors; message?: string; values?: StatusFormValues };

export async function saveMemberStatus(
  slug: string,
  memberId: string,
  _prev: StatusFormState,
  formData: FormData,
): Promise<StatusFormState> {
  const org = await requireOrgAccess(slug, canEditMemberStatus);
  if (!(formData instanceof FormData)) return { message: INVALID_REQUEST };
  if (!memberIdSchema.safeParse(memberId).success) return { message: MISSING_MEMBER };

  const values: StatusFormValues = {
    status: text(formData, "status"),
    reason: text(formData, "reason"),
    joined_on: text(formData, "joined_on"),
    expires_on: text(formData, "expires_on"),
  };

  const member = await getMember(org.id, memberId);
  if (!member) return { message: MISSING_MEMBER, values };

  // Refuses statuses the lifecycle does not allow from the member's current status.
  const parsed = parseMemberStatusChange(values, member.status);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const unchanged =
    parsed.data.status === member.status &&
    parsed.data.joined_on === member.joined_on &&
    parsed.data.expires_on === member.expires_on;
  if (unchanged) return { message: "Nothing changed. Choose a new status or change a date.", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_member_membership", {
    p_org: org.id,
    p_member: member.id,
    p_status: parsed.data.status,
    p_reason: parsed.data.status === member.status ? null : parsed.data.reason,
    p_joined_on: parsed.data.joined_on,
    p_expires_on: parsed.data.expires_on,
  });

  if (error) {
    // The member's status may have changed since the form was opened.
    if (error.hint === "invalid_transition") {
      return { errors: { status: invalidTransitionMessage(member.status, parsed.data.status) }, values };
    }
    if (error.hint === "dates_order") return { errors: { expires_on: "The expiry date cannot be before the joined date." }, values };
    if (error.hint === "reason_required") return { errors: { reason: "Say why the status changes." }, values };
    if (error.code === "ML001" || error.code === "ML002") return { message: error.message, values };
    if (error.code === "P0002") return { message: MISSING_MEMBER, values };
    console.error("saveMemberStatus failed", { code: error.code });
    return { message: "We could not save the status. Please try again.", values };
  }
  // History row (with the reason): written by the members_record_status trigger.

  revalidateMemberPages(org.slug, member.id);
  redirect(`/o/${org.slug}/members/${member.id}?saved=status`);
}

// ---------------------------------------------------------------------------------------------
// CSV import (owners and admins)
// ---------------------------------------------------------------------------------------------

export type ImportFormState = { error?: string; report?: ImportReport; fileName?: string };

export async function importMembersCsv(slug: string, _prev: ImportFormState, formData: FormData): Promise<ImportFormState> {
  const org = await requireOrgAccess(slug, canImportMembers);
  if (!(formData instanceof FormData)) return { error: INVALID_REQUEST };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  const fileName = file.name.slice(0, 120);
  if (file.size > IMPORT_MAX_BYTES) {
    return { error: "The file is larger than 1 MB. Split it into smaller files and import each one.", fileName };
  }
  if (!/\.csv$/i.test(file.name) && !/^text\/(csv|plain)$|^application\/vnd\.ms-excel$/.test(file.type)) {
    return { error: "Choose a .csv file. In Excel or Google Sheets, use “Save as” or “Download” → CSV.", fileName };
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return { error: "The file is not UTF-8 text. Save it again as “CSV UTF-8” and try again.", fileName };
  }

  let levels: Level[];
  let existing: Set<string>;
  try {
    [levels, existing] = await Promise.all([getOrgLevels(org.id), getOrgMemberEmailKeys(org.id)]);
  } catch {
    return { error: "We could not check the file against your members. Please try again.", fileName };
  }

  const prepared = prepareMemberImport(text, levels, existing);
  if (!prepared.ok) return { error: prepared.error, fileName };

  let dbResults = parseImportDbResults([]);
  if (prepared.candidates.length > 0) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("import_members", {
      p_org: org.id,
      p_rows: prepared.candidates as unknown as Json,
    });
    if (error) {
      console.error("import_members failed", { code: error.code });
      return { error: "We could not import the members. Nothing was saved. Please try again.", fileName };
    }
    dbResults = parseImportDbResults(data);
    if (!dbResults) {
      return { error: "The import finished but its result could not be read. Check the members table before trying again.", fileName };
    }
    // Audit rows (member.create) and history rows ("Imported from CSV"): written by triggers.
    revalidateMemberPages(org.slug);
  }

  return { report: buildImportReport(prepared, dbResults ?? []), fileName };
}
