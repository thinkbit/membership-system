import { z } from "zod";

import {
  CUSTOM_FIELD_FILE_MAX_BYTES,
  CUSTOM_FIELD_FILE_TYPES,
  isGovernmentIdLabel,
  readOptions,
  type CustomFieldFileMime,
} from "@/lib/domain/custom-field";

/**
 * Join form (public application) rules. Mirrors the DB constraints on membership.applications
 * (supabase/migrations/20261207010000_data_foundation.sql and 20261209094153_applications_consent.sql);
 * the DB and its RLS policy stay the last line of defense.
 */

/** Bump this whenever the privacy notice or consent checkbox text in the join form changes. Stored on each application.
 * v2 (MEM-04-4): the checkbox now lists what the applicant agrees to.
 * v3 (MEM-04-5): the notice covers uploaded files (owners and admins only) and says government IDs are not asked for. */
export const PRIVACY_NOTICE_VERSION = "2026-12-v3";

/** DB check applications_name_length: 1 to 200 characters after trimming. */
export const APPLICANT_NAME_MAX_LENGTH = 200;
/** RFC 5321 limit for a whole address. */
export const APPLICANT_EMAIL_MAX_LENGTH = 254;
/** Longest answer kept for a text custom field. */
export const ANSWER_TEXT_MAX_LENGTH = 500;

export const NAME_REQUIRED_MESSAGE = "Enter your full name.";
export const EMAIL_INVALID_MESSAGE = "Enter a valid email address, like juan@example.com.";
export const LEVEL_REQUIRED_MESSAGE = "Choose a membership level.";
export const LEVEL_UNAVAILABLE_MESSAGE = "That level is not open for applications. Choose one of the levels listed.";
export const CONSENT_REQUIRED_MESSAGE = "You must accept the privacy notice to apply.";

/** Custom field types the join form collects (file fields since MEM-04-5). */
export const JOIN_FORM_FIELD_TYPES = ["text", "choice", "date", "file"] as const;
export type JoinFormFieldType = (typeof JOIN_FORM_FIELD_TYPES)[number];

/** A custom field shown on the join form (from membership.custom_fields). */
export type JoinFormField = {
  id: string;
  label: string;
  fieldType: JoinFormFieldType;
  options: string[];
  required: boolean;
};

/**
 * Turns a custom_fields row into a join form field, or null when the form must not show it: an
 * unknown type, or a label that asks for a government ID (a field saved before the MEM-04-5
 * blocklist existed is never shown to applicants). Options that are not text are dropped.
 */
export function toJoinFormField(row: {
  id: string;
  label: string;
  field_type: string;
  options: unknown;
  required: boolean;
}): JoinFormField | null {
  const fieldType = JOIN_FORM_FIELD_TYPES.find((type) => type === row.field_type);
  if (!fieldType || isGovernmentIdLabel(row.label)) return null;
  return { id: row.id, label: row.label, fieldType, options: readOptions(row.options), required: row.required };
}

const nameSchema = z
  .string({ error: NAME_REQUIRED_MESSAGE })
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, NAME_REQUIRED_MESSAGE)
      .max(APPLICANT_NAME_MAX_LENGTH, `Your name must be at most ${APPLICANT_NAME_MAX_LENGTH} characters.`),
  );

const emailSchema = z
  .string({ error: EMAIL_INVALID_MESSAGE })
  .trim()
  .toLowerCase()
  .pipe(
    z
      .email(EMAIL_INVALID_MESSAGE)
      .max(APPLICANT_EMAIL_MAX_LENGTH, `The email address must be at most ${APPLICANT_EMAIL_MAX_LENGTH} characters.`),
  );

const levelIdSchema = z.string({ error: LEVEL_REQUIRED_MESSAGE }).trim().min(1, LEVEL_REQUIRED_MESSAGE);

/** A checked HTML checkbox sends "on" (or the value set on it). Anything else means "not accepted". */
const consentSchema = z.literal(["on", "true", "yes"], { error: CONSENT_REQUIRED_MESSAGE });

/** The fixed part of the join form. Custom field answers are checked by parseApplicationInput. */
export const applicationInputSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  levelId: levelIdSchema,
  consent: consentSchema,
});

export type ApplicationField = "name" | "email" | "levelId" | "consent";
const APPLICATION_FIELDS: readonly string[] = ["name", "email", "levelId", "consent"];

export type ApplicationFieldErrors = Partial<Record<ApplicationField, string>> & {
  /** One message per custom field id. */
  answers?: Record<string, string>;
};

/** Columns written to membership.applications (org_id and consent are added by the caller). */
export type ApplicationInput = {
  applicant_name: string;
  applicant_email: string;
  level_id: string;
  answers: Record<string, string>;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    year >= 1900 &&
    year <= 2100 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Checks one custom field answer. Returns the value to store, undefined to store nothing, or an error. */
function parseAnswer(field: JoinFormField, raw: unknown): { value?: string; error?: string } {
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    return { error: `Enter a valid answer for "${field.label}".` };
  }
  const value = (raw ?? "").trim();
  if (value === "") return field.required ? { error: `"${field.label}" is required.` } : {};

  switch (field.fieldType) {
    case "text":
      if (value.length > ANSWER_TEXT_MAX_LENGTH) {
        return { error: `"${field.label}" must be at most ${ANSWER_TEXT_MAX_LENGTH} characters.` };
      }
      return { value };
    case "choice":
      return field.options.includes(value) ? { value } : { error: `Choose one of the options for "${field.label}".` };
    case "date":
      return isCalendarDate(value) ? { value } : { error: `Enter a valid date for "${field.label}".` };
    case "file":
      // Files are checked by parseFileAnswer; a text value sent for a file field is ignored.
      return {};
  }
}

/** A file chosen for a file field, as the server read it: its size and the type found in its first bytes. */
export type SubmittedFile = { size: number; type: CustomFieldFileMime | null };

/** A file that passed the checks, to upload once the application is saved. */
export type AcceptedFile = { fieldId: string; type: CustomFieldFileMime };

export const FILE_TYPES_TEXT = "a JPG, PNG, WebP or PDF file";

/** Checks the file chosen for one file field (bucket custom-field-files: 5 MB, jpg/png/webp/pdf). */
function parseFileAnswer(field: JoinFormField, file: SubmittedFile | undefined): { file?: AcceptedFile; error?: string } {
  if (!file || file.size === 0) return field.required ? { error: `"${field.label}" is required. Choose a file.` } : {};
  if (file.size > CUSTOM_FIELD_FILE_MAX_BYTES) return { error: `"${field.label}" must be 5 MB or smaller.` };
  if (!file.type || !Object.hasOwn(CUSTOM_FIELD_FILE_TYPES, file.type)) {
    return { error: `"${field.label}" must be ${FILE_TYPES_TEXT}.` };
  }
  return { file: { fieldId: field.id, type: file.type } };
}

export type ApplicationContext = {
  /** Ids of the levels that may be chosen: the ACTIVE levels of this org only. */
  levelIds: readonly string[];
  /** Custom fields of this org shown on the form. */
  fields: readonly JoinFormField[];
};

/**
 * Validates a join form submission on the server. Every value is untrusted: the level must be one
 * of `context.levelIds` (so an archived level or another org's level is refused even when the
 * request is edited), answers are kept only for this org's fields, and the privacy notice must be
 * accepted. Returns the row to write, or one message per invalid field.
 */
export function parseApplicationInput(
  input: {
    name?: unknown;
    email?: unknown;
    levelId?: unknown;
    consent?: unknown;
    answers?: Record<string, unknown>;
    /** Files chosen for file fields, keyed by field id. */
    files?: Record<string, SubmittedFile | undefined>;
  },
  context: ApplicationContext,
): { ok: true; data: ApplicationInput; files: AcceptedFile[] } | { ok: false; errors: ApplicationFieldErrors } {
  const errors: ApplicationFieldErrors = {};
  const parsed = applicationInputSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string" && APPLICATION_FIELDS.includes(key)) {
        errors[key as ApplicationField] ??= issue.message;
      }
    }
  } else if (!context.levelIds.includes(parsed.data.levelId)) {
    errors.levelId = LEVEL_UNAVAILABLE_MESSAGE;
  }

  const answers: Record<string, string> = {};
  const answerErrors: Record<string, string> = {};
  const files: AcceptedFile[] = [];
  const rawAnswers = input.answers ?? {};
  const rawFiles = input.files ?? {};
  for (const field of context.fields) {
    if (field.fieldType === "file") {
      const result = parseFileAnswer(field, Object.hasOwn(rawFiles, field.id) ? rawFiles[field.id] : undefined);
      if (result.error) answerErrors[field.id] = result.error;
      else if (result.file) files.push(result.file);
      continue;
    }
    const raw = Object.hasOwn(rawAnswers, field.id) ? rawAnswers[field.id] : undefined;
    const result = parseAnswer(field, raw);
    if (result.error) answerErrors[field.id] = result.error;
    else if (result.value !== undefined) answers[field.id] = result.value;
  }
  if (Object.keys(answerErrors).length > 0) errors.answers = answerErrors;

  if (!parsed.success || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      applicant_name: parsed.data.name,
      applicant_email: parsed.data.email,
      level_id: parsed.data.levelId,
      answers,
    },
    files,
  };
}

/** Form field name of a custom field answer. */
export function answerFieldName(fieldId: string): string {
  return `answer:${fieldId}`;
}

/** Reads the files chosen for file fields (`answer:<id>` entries that are files) from submitted form data. */
export function readFiles(formData: FormData): Record<string, File> {
  const files: Record<string, File> = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("answer:") || typeof value === "string") continue;
    const id = key.slice("answer:".length);
    if (id !== "__proto__") files[id] = value;
  }
  return files;
}

/** Reads custom field answers (`answer:<id>` entries) from submitted form data. */
export function readAnswers(formData: FormData): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("answer:") || typeof value !== "string") continue;
    const id = key.slice("answer:".length);
    if (id !== "__proto__") answers[id] = value;
  }
  return answers;
}

export const TOO_MANY_FROM_EMAIL_MESSAGE =
  "We already received several applications from this email address today. Please try again tomorrow.";
export const TOO_MANY_FOR_ORG_MESSAGE =
  "This organization is receiving many applications right now. Please try again in a few minutes.";

/**
 * Message for a database error on submit, or null when it is not one the visitor can act on.
 * AP004/AP005 come from the abuse limits in trigger applications_before_insert (MEM-04-2).
 */
export function submitErrorMessage(code: string | undefined): string | null {
  switch (code) {
    case "AP004":
      return TOO_MANY_FROM_EMAIL_MESSAGE;
    case "AP005":
      return TOO_MANY_FOR_ORG_MESSAGE;
    default:
      return null;
  }
}

/** A field of the join form in screen order: a fixed field, or a custom field answer by id. */
export type JoinFormErrorTarget = { field: ApplicationField } | { answer: string };

/**
 * The invalid fields of a rejected join form submission, in the order they appear on the screen
 * (level, name, email, custom fields in `fieldIds` order, consent). The form moves focus to the
 * first one and the error summary counts them.
 */
export function joinFormErrorTargets(errors: ApplicationFieldErrors, fieldIds: readonly string[]): JoinFormErrorTarget[] {
  const targets: JoinFormErrorTarget[] = [];
  for (const field of ["levelId", "name", "email"] as const) if (errors[field]) targets.push({ field });
  for (const id of fieldIds) if (errors.answers?.[id]) targets.push({ answer: id });
  if (errors.consent) targets.push({ field: "consent" });
  return targets;
}

/** Text of the error summary shown above a rejected join form. */
export function joinFormErrorSummary(count: number): string {
  return count === 1 ? "Fix the field marked below, then submit again." : `Fix the ${count} fields marked below, then submit again.`;
}
