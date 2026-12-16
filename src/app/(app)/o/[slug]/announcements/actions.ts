"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { parseAnnouncementInput, segmentToJson, type AnnouncementFieldErrors } from "@/lib/domain/announcement";
import { canManageCommunications } from "@/lib/domain/email-template";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type AnnouncementFormValues = {
  subject: string;
  body: string;
  levelIds: string[];
  statuses: string[];
  batch: string;
};

export type AnnouncementFormState = {
  errors?: AnnouncementFieldErrors;
  message?: string;
  values?: AnnouncementFormValues;
};

const INVALID_REQUEST_MESSAGE = "That request was not valid. Reload the page and try again.";
const ALREADY_SENT_MESSAGE = "This announcement was already sent. It is in the sent log.";

const slugArgSchema = z.string();
const idSchema = z.uuid();
const intentSchema = z.enum(["draft", "send"]);

/**
 * Owner or admin of the org from the slug; everyone else (treasurer, member, platform admin,
 * outsider) gets HTTP 403 and nothing is written. RLS and send_announcement() check again.
 */
async function requireCommunicationsManager(slug: unknown): Promise<OrgSummary> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canManageCommunications(org.access)) forbidden();
  return org;
}

function readValues(formData: FormData): AnnouncementFormValues {
  const strings = (name: string) => formData.getAll(name).filter((v): v is string => typeof v === "string");
  return {
    subject: formData.get("subject")?.toString() ?? "",
    body: formData.get("body")?.toString() ?? "",
    levelIds: strings("levelIds"),
    statuses: strings("statuses"),
    batch: formData.get("batch")?.toString() ?? "",
  };
}

function sendErrorMessage(error: { code?: string; hint?: string }): string {
  if (error.code === "55000") return ALREADY_SENT_MESSAGE;
  if (error.code === "22023" && error.hint === "no_recipients") {
    return "No members are in this segment, so nothing was sent. Change the levels, statuses or batch.";
  }
  if (error.code === "22023") return "A level in this segment is not part of this organization. Choose the levels again.";
  return "We could not send the announcement. Please try again.";
}

/**
 * Saves an announcement draft and, with intent "send", sends it. `announcementId` is created by
 * the page before the form is shown, so submitting the same form twice updates or re-sends the
 * same announcement instead of creating a second one, and send_announcement() refuses a second
 * send: the outbox rows are never doubled.
 */
export async function saveAnnouncement(
  slug: string,
  announcementId: string,
  _prev: AnnouncementFormState,
  formData: FormData,
): Promise<AnnouncementFormState> {
  const org = await requireCommunicationsManager(slug);
  if (!(formData instanceof FormData)) return { message: INVALID_REQUEST_MESSAGE };
  if (!idSchema.safeParse(announcementId).success) return { message: INVALID_REQUEST_MESSAGE };
  const intent = intentSchema.safeParse(formData.get("intent") ?? "draft");
  if (!intent.success) return { message: INVALID_REQUEST_MESSAGE };
  const values = readValues(formData);

  const parsed = parseAnnouncementInput(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  // Level ids must belong to this org (another org's level would be refused by the database too).
  let levelIds: Set<string>;
  try {
    levelIds = new Set((await getOrgLevels(org.id)).map((level) => level.id));
  } catch {
    return { message: "We could not check the levels. Please try again.", values };
  }
  if (parsed.data.segment.levelIds.some((id) => !levelIds.has(id))) {
    return { errors: { levelIds: "Choose levels of this organization." }, values };
  }

  const supabase = await createClient();
  const content = { subject: parsed.data.subject, body: parsed.data.body, segment: segmentToJson(parsed.data.segment) };

  const { data: existing, error: readError } = await supabase
    .from("announcements")
    .select("id, sent_at")
    .eq("org_id", org.id)
    .eq("id", announcementId)
    .maybeSingle();
  if (readError) return { message: "We could not save the announcement. Please try again.", values };
  if (existing?.sent_at) return { message: ALREADY_SENT_MESSAGE, values };

  if (existing) {
    const { error } = await supabase.from("announcements").update(content).eq("org_id", org.id).eq("id", announcementId);
    if (error) {
      return { message: error.code === "55000" ? ALREADY_SENT_MESSAGE : "We could not save the announcement. Please try again.", values };
    }
  } else {
    const user = await requireUser();
    const { error } = await supabase
      .from("announcements")
      .insert({ ...content, id: announcementId, org_id: org.id, created_by: user.id });
    // 23505: the same form was submitted twice at once; the first insert won and is used below.
    if (error && error.code !== "23505") {
      return { message: "We could not save the announcement. Please try again.", values };
    }
    if (error) {
      const { data: winner } = await supabase
        .from("announcements")
        .select("id")
        .eq("org_id", org.id)
        .eq("id", announcementId)
        .maybeSingle();
      if (!winner) return { message: INVALID_REQUEST_MESSAGE, values };
    }
  }

  revalidatePath(`/o/${org.slug}/announcements`);
  if (intent.data === "draft") redirect(`/o/${org.slug}/announcements/${announcementId}?saved=draft`);

  const { data: count, error } = await supabase.rpc("send_announcement", { p_announcement: announcementId });
  if (error) {
    if (!["55000", "22023", "42501"].includes(error.code)) console.error("send_announcement failed", error.code);
    return { message: sendErrorMessage(error), values };
  }
  revalidatePath(`/o/${org.slug}/announcements`);
  revalidatePath(`/o/${org.slug}/outbox`);
  revalidatePath("/announcements");
  redirect(`/o/${org.slug}/announcements?saved=sent&count=${typeof count === "number" ? count : 0}`);
}

export type DeleteAnnouncementState = { message?: string };

/** Deletes a draft. Sent announcements cannot be deleted (RLS), so they stay in the sent log. */
export async function deleteAnnouncementDraft(slug: string, announcementId: string): Promise<DeleteAnnouncementState> {
  const org = await requireCommunicationsManager(slug);
  if (!idSchema.safeParse(announcementId).success) return { message: INVALID_REQUEST_MESSAGE };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("announcements")
    .delete()
    .eq("org_id", org.id)
    .eq("id", announcementId)
    .is("sent_at", null)
    .select("id")
    .maybeSingle();
  if (error || !data) return { message: "We could not delete the draft. Please try again." };
  revalidatePath(`/o/${org.slug}/announcements`);
  redirect(`/o/${org.slug}/announcements?saved=deleted`);
}
