"use server";

import { randomUUID } from "node:crypto";

import { headers } from "next/headers";
import { z } from "zod";

import { getJoinFormFields } from "@/lib/applications";
import {
  LEVEL_UNAVAILABLE_MESSAGE,
  parseApplicationInput,
  PRIVACY_NOTICE_VERSION,
  readAnswers,
  readFiles,
  submitErrorMessage,
  type ApplicationFieldErrors,
  type JoinFormField,
  type SubmittedFile,
} from "@/lib/domain/application";
import {
  applicationFilePath,
  CUSTOM_FIELD_FILE_MAX_BYTES,
  CUSTOM_FIELD_FILE_TYPES,
  CUSTOM_FIELD_FILES_BUCKET,
  sniffCustomFieldFileType,
} from "@/lib/domain/custom-field";
import { getPublicJoinData } from "@/lib/levels";
import { checkRateLimit, RATE_LIMITED_MESSAGE } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

export type JoinFormValues = {
  name: string;
  email: string;
  levelId: string;
  consent: boolean;
  /** Custom field answers keyed by field id. */
  answers: Record<string, string>;
  /** File fields a file was chosen for. Browsers do not keep files, so the form asks for them again. */
  files: string[];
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
      /** Labels of file fields whose upload failed after the application was saved (rare). */
      filesNotAttached: string[];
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
    files: [],
  };
}

/**
 * Reads the files chosen for this org's file fields. A file over the size limit is not read; for
 * the others the real type is taken from the first bytes (the browser's type and name are not
 * trusted). Files for other fields are ignored.
 */
async function readSubmittedFiles(
  formData: FormData,
  fields: readonly JoinFormField[],
): Promise<{ files: Record<string, SubmittedFile>; bytes: Record<string, Uint8Array> }> {
  const chosen = readFiles(formData);
  const files: Record<string, SubmittedFile> = {};
  const bytes: Record<string, Uint8Array> = {};
  for (const field of fields) {
    const file = field.fieldType === "file" && Object.hasOwn(chosen, field.id) ? chosen[field.id] : undefined;
    if (!file || file.size === 0) continue;
    if (file.size > CUSTOM_FIELD_FILE_MAX_BYTES) {
      files[field.id] = { size: file.size, type: null };
      continue;
    }
    const content = new Uint8Array(await file.arrayBuffer());
    files[field.id] = { size: content.byteLength, type: sniffCustomFieldFileType(content) };
    bytes[field.id] = content;
  }
  return { files, bytes };
}

/**
 * Submits a membership application from the public join page /o/<slug>/join. No sign-in needed.
 *
 * The org and its ACTIVE levels are loaded from the slug (never from the request), so a level that
 * is archived or belongs to another org is refused even if the request is edited. Every field is
 * validated with zod before anything is written; on any error nothing is saved. The row records
 * the privacy notice version the applicant accepted; the database stamps the consent time.
 * RLS (applications_insert_public) checks the same rules again.
 *
 * Files (MEM-04-5) are checked (size, real type from the first bytes) before anything is saved.
 * The application id is made here, so each file's path <org_id>/applications/<id>/<field_id>.<ext>
 * is stored as its answer in the same insert; the files are then uploaded to the private bucket
 * custom-field-files, which Storage RLS allows only for those exact paths, for 15 minutes. Only
 * the org's owners and admins can read them.
 */
export async function submitApplication(slug: unknown, _prev: JoinFormState, formData: FormData): Promise<JoinFormState> {
  const parsedSlug = slugArgSchema.safeParse(slug);
  if (!parsedSlug.success || !(formData instanceof FormData)) {
    return { status: "editing", message: INVALID_REQUEST_MESSAGE };
  }
  const values = readValues(formData);

  // MEM-SEC: 10 submits per network per minute, before anything is read or saved.
  if (!(await checkRateLimit("join", await headers()))) {
    return { status: "editing", message: RATE_LIMITED_MESSAGE, values: { ...values, files: [] } };
  }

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

  const submitted = await readSubmittedFiles(formData, fields);

  // Echo back only answers to this org's text, choice and date fields (never file contents).
  const echoedValues: JoinFormValues = {
    ...values,
    answers: Object.fromEntries(
      fields
        .filter((f) => f.fieldType !== "file" && Object.hasOwn(values.answers, f.id))
        .map((f) => [f.id, values.answers[f.id]]),
    ),
    files: Object.keys(submitted.files),
  };

  const parsed = parseApplicationInput(
    {
      name: formData.get("name") ?? undefined,
      email: formData.get("email") ?? undefined,
      levelId: formData.get("levelId") ?? undefined,
      consent: formData.get("consent") ?? undefined,
      answers: values.answers,
      files: submitted.files,
    },
    { levelIds: levels.map((level) => level.id), fields },
  );
  if (!parsed.ok) return { status: "editing", errors: parsed.errors, values: echoedValues };

  const level = levels.find((l) => l.id === parsed.data.level_id);
  if (!level) return { status: "editing", errors: { levelId: LEVEL_UNAVAILABLE_MESSAGE }, values: echoedValues };

  const applicationId = randomUUID();
  const uploads = parsed.files.map((file) => ({
    fieldId: file.fieldId,
    contentType: file.type,
    path: applicationFilePath(org.id, applicationId, file.fieldId, CUSTOM_FIELD_FILE_TYPES[file.type]),
  }));
  const answers: Record<string, string> = { ...parsed.data.answers };
  for (const upload of uploads) answers[upload.fieldId] = upload.path;

  const supabase = await createClient();
  // No .select(): anonymous visitors may insert applications but never read them back.
  const { error } = await supabase.from("applications").insert({
    ...parsed.data,
    id: applicationId,
    answers,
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

  // The application is saved; upload its files. A failure here cannot undo the application, so
  // the confirmation names the files that did not arrive.
  const filesNotAttached: string[] = [];
  for (const upload of uploads) {
    const { error: uploadError } = await supabase.storage
      .from(CUSTOM_FIELD_FILES_BUCKET)
      .upload(upload.path, submitted.bytes[upload.fieldId], { contentType: upload.contentType, upsert: false });
    if (uploadError) {
      console.error("application file upload failed", uploadError.name);
      filesNotAttached.push(fields.find((f) => f.id === upload.fieldId)?.label ?? "A file");
    }
  }

  return {
    status: "submitted",
    orgName: org.name,
    levelName: level.name,
    email: parsed.data.applicant_email,
    autoApproved: level.approval === "auto",
    filesNotAttached,
  };
}
