import { z } from "zod";

import { sniffImageType } from "@/lib/domain/organization-settings";

/**
 * Custom fields builder rules (MEM-04-5): the extra questions an org adds to its public join form.
 * Mirrors the DB rules on membership.custom_fields (supabase/migrations/20261207010000_data_foundation.sql
 * and 20261210174912_custom_fields_builder.sql); the DB trigger and RLS stay the last line of defense.
 */

export const CUSTOM_FIELD_TYPES = ["text", "choice", "date", "file"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Text",
  choice: "Choice (pick one)",
  date: "Date",
  file: "File upload",
};

export const CUSTOM_FIELD_TYPE_DESCRIPTIONS: Record<CustomFieldType, string> = {
  text: "A short answer, up to 500 characters.",
  choice: "The applicant picks one of your options.",
  date: "A calendar date.",
  file: "A JPG, PNG, WebP or PDF file up to 5 MB, readable only by owners and admins.",
};

/** DB check custom_fields_label_length: 1 to 100 characters after trimming. */
export const CUSTOM_FIELD_LABEL_MAX_LENGTH = 100;
export const CUSTOM_FIELD_OPTION_MAX_LENGTH = 100;
export const CUSTOM_FIELD_MAX_OPTIONS = 50;
/** Most custom fields one org may have. Keeps the join form short. */
export const MAX_CUSTOM_FIELDS = 30;
/**
 * Most file fields one org may have (also enforced by the DB). Two 5 MB files fit in the server
 * action body limit (experimental.serverActions.bodySizeLimit in next.config.ts).
 */
export const MAX_FILE_FIELDS = 2;

/** Org roles that may add, edit, delete and reorder custom fields (matches the RLS write policies). */
export const CUSTOM_FIELD_MANAGER_ROLES = ["owner", "admin"] as const;

export function canManageCustomFields(access: string | null | undefined): boolean {
  return CUSTOM_FIELD_MANAGER_ROLES.some((role) => role === access);
}

// ---------------------------------------------------------------------------------------------
// Government ID blocklist
// ---------------------------------------------------------------------------------------------

export const GOVERNMENT_ID_LABEL_MESSAGE =
  "Government IDs are not collected. Fields such as TIN, SSS, GSIS, PhilHealth, Pag-IBIG, UMID, PhilSys, passport, driver's license, PRC, postal or voter's ID numbers are blocked to protect applicants' privacy. Ask for something else.";

/** Removes the spaces inside a run of single letters or digits, so "t i n" (from "T.I.N.") becomes "tin". */
const SINGLE_CHARACTER_RUN = /(?<=(?:^| )[a-z0-9]) (?=[a-z0-9](?: |$))/g;

/**
 * The form of a label that the blocklist is matched against: accents removed, lower case,
 * apostrophes dropped ("driver's" -> "drivers"), every other run of punctuation or spaces turned
 * into one space, and spelled-out letters joined ("S.S.S." -> "sss").
 * Mirror of membership.custom_field_label_key() in the database.
 */
export function labelMatchKey(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['‘’`´]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(SINGLE_CHARACTER_RUN, "");
}

/**
 * Philippine government ID numbers and documents (and their usual abbreviations) that a join form
 * must not ask for. Matched on whole words of labelMatchKey(label), so "Martin" or "meeting" never
 * match "tin". Mirror of membership.is_government_id_label() in the database: change both together.
 */
const BLOCKED_LABEL_PATTERNS: readonly RegExp[] = [
  /\b(tin|sss|ssn|gsis|umid|hdmf|philsys|philid|ephilid|prc|lto|nbi|osca|comelec|pasaporte|lisensya)\b/,
  /\bphil ?health\b/,
  /\bpag ?ibig\b/,
  /\bpassports?\b/,
  /\bsocial security\b/,
  /\btax(payer)? (identification|id|number|no)\b/,
  /\bnational (id|identification|identity)\b/,
  /\bphilippine identification\b/,
  /\bunified multi ?purpose\b/,
  /\bdriv(er|ers|ing) licen[cs]e\b/,
  /\bvoters? (id|identification|certificate|cert|card|number|no)\b/,
  /\bpostal (id|identification)\b/,
  /\bpwd (id|card|number|no)\b/,
  /\bsenior citizens? (id|card|number|no)\b/,
  /\b(gov|govt|government) (issued )?(id|identification)\b/,
  /\bvalid (id|identification)\b/,
  /\bpolice clearance\b/,
];

/** Also matched with every space removed, to catch "Phil Health", "Pass port" or "P a g I B I G". */
const BLOCKED_LABEL_COMPACT = [
  "philhealth",
  "pagibig",
  "passport",
  "philsys",
  "socialsecurity",
  "taxidentification",
  "taxpayeridentification",
  "driverslicen",
  "driverlicen",
  "drivinglicen",
] as const;

/** True when the label asks for a government ID (TIN, SSS number, passport no., PhilHealth ID, ...). */
export function isGovernmentIdLabel(label: string): boolean {
  const key = labelMatchKey(label);
  if (key === "") return false;
  if (BLOCKED_LABEL_PATTERNS.some((pattern) => pattern.test(key))) return true;
  const compact = key.replace(/ /g, "");
  return BLOCKED_LABEL_COMPACT.some((word) => compact.includes(word));
}

// ---------------------------------------------------------------------------------------------
// Builder form
// ---------------------------------------------------------------------------------------------

export const LABEL_REQUIRED_MESSAGE = "Enter a label for the field.";
export const FIELD_TYPE_REQUIRED_MESSAGE = "Choose a field type.";
export const OPTIONS_REQUIRED_MESSAGE = "Add at least one option, one per line.";

/** Trims a label and collapses inner whitespace, as it is stored. */
export function normalizeFieldLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ");
}

const labelSchema = z
  .string({ error: LABEL_REQUIRED_MESSAGE })
  .transform(normalizeFieldLabel)
  .pipe(
    z
      .string()
      .min(1, LABEL_REQUIRED_MESSAGE)
      .max(CUSTOM_FIELD_LABEL_MAX_LENGTH, `The label must be at most ${CUSTOM_FIELD_LABEL_MAX_LENGTH} characters.`)
      .refine((label) => !isGovernmentIdLabel(label), GOVERNMENT_ID_LABEL_MESSAGE),
  );

const fieldTypeSchema = z.enum(CUSTOM_FIELD_TYPES, { error: FIELD_TYPE_REQUIRED_MESSAGE });

/** A checked HTML checkbox sends "on". Anything else (or nothing) means "not required". */
const requiredSchema = z.unknown().optional().transform((value) => value === "on" || value === "true");

/** Options typed one per line: trimmed, blank lines dropped. */
export function splitOptions(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line !== "");
}

const optionsSchema = z
  .string()
  .default("")
  .transform(splitOptions)
  .pipe(
    z
      .array(
        z
          .string()
          .max(CUSTOM_FIELD_OPTION_MAX_LENGTH, `Each option must be at most ${CUSTOM_FIELD_OPTION_MAX_LENGTH} characters.`),
      )
      .max(CUSTOM_FIELD_MAX_OPTIONS, `Add at most ${CUSTOM_FIELD_MAX_OPTIONS} options.`)
      .refine(
        (options) => new Set(options.map((o) => o.toLowerCase())).size === options.length,
        "Each option must be different.",
      ),
  );

export const customFieldInputSchema = z
  .object({
    label: labelSchema,
    fieldType: fieldTypeSchema,
    required: requiredSchema,
    options: optionsSchema,
  })
  .superRefine((value, ctx) => {
    if (value.fieldType === "choice" && value.options.length === 0) {
      ctx.addIssue({ code: "custom", path: ["options"], message: OPTIONS_REQUIRED_MESSAGE });
    }
  });

export type CustomFieldFormField = "label" | "fieldType" | "options";
export type CustomFieldFieldErrors = Partial<Record<CustomFieldFormField, string>>;
const FORM_FIELDS: readonly string[] = ["label", "fieldType", "options"];

/** Columns written to membership.custom_fields (org_id and sort_order are added by the caller). */
export type CustomFieldInput = {
  label: string;
  field_type: CustomFieldType;
  required: boolean;
  options: string[];
};

/**
 * Validates the builder form on the server. Options are kept only for choice fields (they must
 * have at least one); the label must not ask for a government ID.
 */
export function parseCustomFieldInput(input: {
  label?: unknown;
  fieldType?: unknown;
  required?: unknown;
  options?: unknown;
}): { ok: true; data: CustomFieldInput } | { ok: false; errors: CustomFieldFieldErrors } {
  const parsed = customFieldInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors: CustomFieldFieldErrors = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string" && FORM_FIELDS.includes(key)) errors[key as CustomFieldFormField] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const { label, fieldType, required, options } = parsed.data;
  return {
    ok: true,
    data: { label, field_type: fieldType, required, options: fieldType === "choice" ? options : [] },
  };
}

/** The field of the org that already uses `label` (any case), other than `exceptId`. */
export function findFieldWithLabel<T extends { id: string; label: string }>(
  fields: readonly T[],
  label: string,
  exceptId: string | null,
): T | undefined {
  const wanted = normalizeFieldLabel(label).toLowerCase();
  return fields.find((field) => field.id !== exceptId && normalizeFieldLabel(field.label).toLowerCase() === wanted);
}

export function labelTakenMessage(label: string): string {
  return `A field labelled "${label}" already exists. Use a different label.`;
}

export const TOO_MANY_FIELDS_MESSAGE = `An organization can have at most ${MAX_CUSTOM_FIELDS} custom fields. Delete one first.`;
export const FILE_TYPE_LOCKED_MESSAGE =
  "A file field cannot change type, and other fields cannot become file fields. Add a new field instead.";
export const TOO_MANY_FILE_FIELDS_MESSAGE = `An organization can have at most ${MAX_FILE_FIELDS} file fields. Delete one or choose another type.`;

/** Options of a custom_fields row as text, ignoring anything that is not a string. */
export function readOptions(options: unknown): string[] {
  return Array.isArray(options) ? options.filter((o): o is string => typeof o === "string") : [];
}

// ---------------------------------------------------------------------------------------------
// File answers (bucket custom-field-files: private, 5 MB, jpg/png/webp/pdf)
// ---------------------------------------------------------------------------------------------

export const CUSTOM_FIELD_FILES_BUCKET = "custom-field-files";
export const CUSTOM_FIELD_FILE_MAX_BYTES = 5 * 1024 * 1024;

export const CUSTOM_FIELD_FILE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
} as const;

export type CustomFieldFileMime = keyof typeof CUSTOM_FIELD_FILE_TYPES;
export type CustomFieldFileExtension = (typeof CUSTOM_FIELD_FILE_TYPES)[CustomFieldFileMime];

/** `accept` attribute of a file input: a hint for the file picker only; the server checks the bytes. */
export const CUSTOM_FIELD_FILE_ACCEPT = ".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf";
export const CUSTOM_FIELD_FILE_HINT = "JPG, PNG, WebP or PDF, up to 5 MB.";

/** Detects the real file type from its first bytes (the browser's file type and name are not trusted). */
export function sniffCustomFieldFileType(bytes: Uint8Array): CustomFieldFileMime | null {
  const image = sniffImageType(bytes);
  if (image) return image;
  // "%PDF-"
  if ([0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b)) return "application/pdf";
  return null;
}

/**
 * Where an applicant's file for one field is stored: <org_id>/applications/<application_id>/<field_id>.<ext>.
 * Every part comes from the server (no user-supplied file name). The DB checks the application's
 * answer holds exactly this path, and Storage RLS lets the upload through only for that path.
 */
export function applicationFilePath(
  orgId: string,
  applicationId: string,
  fieldId: string,
  extension: CustomFieldFileExtension,
): string {
  return `${orgId}/applications/${applicationId}/${fieldId}.${extension}`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const APPLICATION_FILE_PATH = new RegExp(`^(${UUID})/applications/(${UUID})/(${UUID})\\.(jpg|png|webp|pdf)$`);

/** The parts of an application file path, or null when `path` is not one. */
export function parseApplicationFilePath(
  path: unknown,
): { orgId: string; applicationId: string; fieldId: string; extension: CustomFieldFileExtension } | null {
  if (typeof path !== "string") return null;
  const match = APPLICATION_FILE_PATH.exec(path);
  if (!match) return null;
  return {
    orgId: match[1],
    applicationId: match[2],
    fieldId: match[3],
    extension: match[4] as CustomFieldFileExtension,
  };
}
