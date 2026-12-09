"use server";

import { z } from "zod";

import { getJoinFormFields } from "@/lib/applications";
import {
  LEVEL_UNAVAILABLE_MESSAGE,
  parseApplicationInput,
  PRIVACY_NOTICE_VERSION,
  readAnswers,
  submitErrorMessage,
  type ApplicationFieldErrors,
} from "@/lib/domain/application";
import { getPublicJoinData } from "@/lib/levels";
import { createClient } from "@/lib/supabase/server";

export type JoinFormValues = {
  name: string;
  email: string;
  levelId: string;
  consent: boolean;
  /** Custom field answers keyed by field id. */
  answers: Record<string, string>;
};

export type JoinFormState =
  | { status: "editing"; errors?: ApplicationFieldErrors; message?: string; values?: JoinFormValues }
  | {
      status: "submitted";
      orgName: string;
      levelName: string;
      email: string;
      /** The level approves automatically (MEM-04-2): the database approves the application at once. */
      autoApproved: boolean;
    };

const INVALID_REQUEST_MESSAGE = "That request was not valid. Reload the page and try again.";
const LOAD_FAILED_MESSAGE = "We could not load this organization's join form. Please try again.";
const SAVE_FAILED_MESSAGE = "We could not send your application. Please try again.";

/*
 * Server actions are public POST endpoints, and the slug bound with .bind() on the client is sent
 * back by the browser, so every argument is untrusted and checked here.
 */
const slugArgSchema = z.string();

function readValues(formData: FormData): JoinFormValues {
  return {
    name: formData.get("name")?.toString() ?? "",
    email: formData.get("email")?.toString() ?? "",
    levelId: formData.get("levelId")?.toString() ?? "",
    consent: formData.get("consent") !== null,
    answers: readAnswers(formData),
  };
}

/**
 * Submits a membership application from the public join page /o/<slug>/join. No sign-in needed.
 *
 * The org and its ACTIVE levels are loaded from the slug (never from the request), so a level that
 * is archived or belongs to another org is refused even if the request is edited. Every field is
 * validated with zod before anything is written; on any error nothing is saved. The row records
 * the privacy notice version the applicant accepted; the database stamps the consent time.
 * RLS (applications_insert_public) checks the same rules again.
 */
export async function submitApplication(slug: unknown, _prev: JoinFormState, formData: FormData): Promise<JoinFormState> {
  const parsedSlug = slugArgSchema.safeParse(slug);
  if (!parsedSlug.success || !(formData instanceof FormData)) {
    return { status: "editing", message: INVALID_REQUEST_MESSAGE };
  }
  const values = readValues(formData);

  let joinData: Awaited<ReturnType<typeof getPublicJoinData>>;
  let fields: Awaited<ReturnType<typeof getJoinFormFields>>;
  try {
    joinData = await getPublicJoinData(parsedSlug.data);
    if (!joinData) return { status: "editing", message: INVALID_REQUEST_MESSAGE };
    fields = await getJoinFormFields(joinData.org.id);
  } catch {
    return { status: "editing", message: LOAD_FAILED_MESSAGE, values };
  }
  const { org, levels } = joinData;

  // Echo back only answers to this org's fields.
  const echoedValues: JoinFormValues = {
    ...values,
    answers: Object.fromEntries(fields.filter((f) => Object.hasOwn(values.answers, f.id)).map((f) => [f.id, values.answers[f.id]])),
  };

  const parsed = parseApplicationInput(
    {
      name: formData.get("name") ?? undefined,
      email: formData.get("email") ?? undefined,
      levelId: formData.get("levelId") ?? undefined,
      consent: formData.get("consent") ?? undefined,
      answers: values.answers,
    },
    { levelIds: levels.map((level) => level.id), fields },
  );
  if (!parsed.ok) return { status: "editing", errors: parsed.errors, values: echoedValues };

  const level = levels.find((l) => l.id === parsed.data.level_id);
  if (!level) return { status: "editing", errors: { levelId: LEVEL_UNAVAILABLE_MESSAGE }, values: echoedValues };

  const supabase = await createClient();
  // No .select(): anonymous visitors may insert applications but never read them back.
  const { error } = await supabase.from("applications").insert({
    ...parsed.data,
    org_id: org.id,
    status: "submitted",
    // Any non-null value records consent; the database replaces it with its own now().
    consent_at: new Date().toISOString(),
    privacy_notice_version: PRIVACY_NOTICE_VERSION,
  });
  if (error) {
    // 42501: RLS refused the row, e.g. the level was archived after the page loaded.
    if (error.code === "42501") {
      return { status: "editing", errors: { levelId: LEVEL_UNAVAILABLE_MESSAGE }, values: echoedValues };
    }
    // AP004/AP005: too many applications (abuse limits); the visitor can try again later.
    const limitMessage = submitErrorMessage(error.code);
    if (limitMessage) return { status: "editing", message: limitMessage, values: echoedValues };
    console.error("submit application failed", error.code);
    return { status: "editing", message: SAVE_FAILED_MESSAGE, values: echoedValues };
  }

  return {
    status: "submitted",
    orgName: org.name,
    levelName: level.name,
    email: parsed.data.applicant_email,
    autoApproved: level.approval === "auto",
  };
}
