"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canManageCommunications,
  isTemplateNameTakenError,
  parseTemplateInput,
  type TemplateFieldErrors,
} from "@/lib/domain/email-template";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export type TemplateFormValues = { name: string; subject: string; body: string };
export type TemplateFormState = { errors?: TemplateFieldErrors; message?: string; values?: TemplateFormValues };

const INVALID_REQUEST_MESSAGE = "That request was not valid. Reload the page and try again.";
const MISSING_MESSAGE = "That template no longer exists.";

/*
 * Server actions are public POST endpoints, and arguments bound with .bind() come back from the
 * browser, so every argument is untrusted and checked here.
 */
const slugArgSchema = z.string();
const idSchema = z.uuid();

/**
 * Resolves the org from the slug and requires an owner or admin of it. Everyone else (treasurer,
 * member, platform admin, outsider, unknown slug) gets HTTP 403 and nothing is written; RLS and
 * the database functions check the role again. The org id never comes from the request.
 */
async function requireCommunicationsManager(slug: unknown): Promise<OrgSummary> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canManageCommunications(org.access)) forbidden();
  return org;
}

function readValues(formData: FormData): TemplateFormValues {
  return {
    name: formData.get("name")?.toString() ?? "",
    subject: formData.get("subject")?.toString() ?? "",
    body: formData.get("body")?.toString() ?? "",
  };
}

/** Best effort: a failed audit write must not undo a saved template, but it is logged. */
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
    target_table: "email_templates",
    target_id: targetId,
    before,
    after,
  });
  if (error) console.error(`audit ${action} failed`, error.code);
}

/**
 * Creates (templateId = null) or updates a template. Validates name, subject and body on the
 * server and refuses unknown merge fields such as {{tin}} with a message (the database refuses
 * them too), then returns to the template list.
 */
export async function saveTemplate(
  slug: string,
  templateId: string | null,
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  const org = await requireCommunicationsManager(slug);
  if (!(formData instanceof FormData)) return { message: INVALID_REQUEST_MESSAGE };
  const values = readValues(formData);
  if (templateId !== null && !idSchema.safeParse(templateId).success) return { message: MISSING_MESSAGE, values };

  const parsed = parseTemplateInput(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const nameTaken = { errors: { name: `A template named "${parsed.data.name}" already exists.` }, values };
  let savedId: string;

  if (templateId === null) {
    const user = await requireUser();
    const { data, error } = await supabase
      .from("email_templates")
      .insert({ ...parsed.data, org_id: org.id, created_by: user.id })
      .select("id")
      .single();
    if (isTemplateNameTakenError(error)) return nameTaken;
    if (error || !data) return { message: "We could not save the template. Please try again.", values };
    savedId = data.id;
    await audit(supabase, org.id, "email_template.create", savedId, null, { name: parsed.data.name });
  } else {
    const { data, error } = await supabase
      .from("email_templates")
      .update(parsed.data)
      .eq("org_id", org.id)
      .eq("id", templateId)
      .select("id")
      .maybeSingle();
    if (isTemplateNameTakenError(error)) return nameTaken;
    // RLS turns a denied or missing row into zero rows, not an error.
    if (error) return { message: "We could not save the template. Please try again.", values };
    if (!data) return { message: MISSING_MESSAGE, values };
    savedId = data.id;
    await audit(supabase, org.id, "email_template.update", savedId, null, { name: parsed.data.name });
  }

  revalidatePath(`/o/${org.slug}/templates`);
  redirect(`/o/${org.slug}/templates?saved=${templateId === null ? "created" : "updated"}`);
}

export type DeleteTemplateState = { message?: string };

/** Deletes a template. Emails already queued from it keep their text. */
export async function deleteTemplate(slug: string, templateId: string): Promise<DeleteTemplateState> {
  const org = await requireCommunicationsManager(slug);
  if (!idSchema.safeParse(templateId).success) return { message: MISSING_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("email_templates")
    .delete()
    .eq("org_id", org.id)
    .eq("id", templateId)
    .select("id, name")
    .maybeSingle();
  if (error || !data) return { message: "We could not delete the template. Please try again." };
  await audit(supabase, org.id, "email_template.delete", data.id, { name: data.name }, null);

  revalidatePath(`/o/${org.slug}/templates`);
  redirect(`/o/${org.slug}/templates?saved=deleted`);
}

export type SendTemplateState = { ok?: boolean; message?: string; outboxId?: string };

/**
 * Queues the template for one member of this org: membership.queue_template_email() checks the
 * role again, takes the recipient's address from the member row (never from the request), fills
 * the merge fields and writes one queued outbox row. Nothing is sent to a real inbox.
 */
export async function sendTemplateToMember(
  slug: string,
  templateId: string,
  _prev: SendTemplateState,
  formData: FormData,
): Promise<SendTemplateState> {
  const org = await requireCommunicationsManager(slug);
  if (!(formData instanceof FormData)) return { ok: false, message: INVALID_REQUEST_MESSAGE };
  if (!idSchema.safeParse(templateId).success) return { ok: false, message: MISSING_MESSAGE };
  const memberId = idSchema.safeParse(formData.get("memberId"));
  if (!memberId.success) return { ok: false, message: "Choose a member to send the email to." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("queue_template_email", {
    p_template: templateId,
    p_member: memberId.data,
  });
  if (error) {
    if (error.code === "P0002") return { ok: false, message: "That member is not in this organization." };
    if (error.code === "42501") return { ok: false, message: MISSING_MESSAGE };
    console.error("queue_template_email failed", error.code);
    return { ok: false, message: "We could not queue the email. Please try again." };
  }

  revalidatePath(`/o/${org.slug}/outbox`);
  return {
    ok: true,
    outboxId: typeof data === "string" ? data : undefined,
    message: "Email queued in the outbox. It is simulated: no real email is sent.",
  };
}
