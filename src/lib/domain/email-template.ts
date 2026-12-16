import { z } from "zod";

/**
 * MEM-09: email templates and merge fields. Pure rules shared by the template editor, the server
 * actions and the unit tests. The database has the same rules (keep both in sync):
 *   MERGE_FIELDS           <-> membership.email_merge_field_names()
 *   findUnknownMergeFields <-> membership.email_template_unknown_fields(text)
 *   renderMergeFields      <-> membership.render_merge_fields(text, jsonb)
 *
 * Templates are plain text. Rendering never produces HTML, and every screen shows the result as
 * text, so a "<script>" typed in a template or a member's name is shown as those characters.
 */

export const MERGE_FIELDS = ["name", "level", "expiry", "amount", "org"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeValues = Partial<Record<MergeField, string | null | undefined>>;

export const MERGE_FIELD_LABELS: Record<MergeField, { label: string; example: string }> = {
  name: { label: "Member's name", example: "Ana Sample" },
  level: { label: "Membership level", example: "Regular" },
  expiry: { label: "Expiry date", example: "31 Dec 2026" },
  amount: { label: "Amount due", example: "₱1,500.00" },
  org: { label: "Organization name", example: "Sample Alumni Association" },
};

/** What a missing value (no expiry date, no amount) becomes in the rendered email. */
export const MISSING_VALUE = "—";

const TOKEN = /\{\{([^{}]*)\}\}/g;

function isMergeField(name: string): name is MergeField {
  return (MERGE_FIELDS as readonly string[]).includes(name);
}

/** "{{name}}" for a field, as typed into a template. */
export function mergeFieldToken(field: MergeField): string {
  return `{{${field}}}`;
}

/** Names used inside {{...}} that are not merge fields, in order of first use, without repeats. */
export function findUnknownMergeFields(text: string): string[] {
  const unknown: string[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const name = match[1].trim();
    if (!isMergeField(name) && !unknown.includes(name)) unknown.push(name);
  }
  return unknown;
}

/** Merge fields a text uses, in order of first use. */
export function usedMergeFields(text: string): MergeField[] {
  const used: MergeField[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const name = match[1].trim();
    if (isMergeField(name) && !used.includes(name)) used.push(name);
  }
  return used;
}

export type RenderResult = { text: string; missing: MergeField[] };

/**
 * Fills the merge fields in one left-to-right pass (a value that contains "{{level}}" is not
 * filled again). A missing or blank value becomes "—" and is listed in `missing`. Unknown
 * {{...}} are left as typed (saving refuses them, so they only appear in an unsaved preview).
 */
export function renderMergeFields(text: string, values: MergeValues): RenderResult {
  const missing: MergeField[] = [];
  const rendered = text.replace(TOKEN, (token, inner: string) => {
    const name = inner.trim();
    if (!isMergeField(name)) return token;
    const value = values[name]?.trim();
    if (value) return value;
    if (!missing.includes(name)) missing.push(name);
    return MISSING_VALUE;
  });
  return { text: rendered, missing };
}

/** Example values for the editor preview. */
export const SAMPLE_MERGE_VALUES: Record<MergeField, string> = Object.fromEntries(
  MERGE_FIELDS.map((field) => [field, MERGE_FIELD_LABELS[field].example]),
) as Record<MergeField, string>;

/** "{{name}}, {{level}}, {{expiry}}, {{amount}} and {{org}}" for messages. */
export function mergeFieldList(): string {
  const tokens = MERGE_FIELDS.map(mergeFieldToken);
  return `${tokens.slice(0, -1).join(", ")} and ${tokens[tokens.length - 1]}`;
}

export function unknownMergeFieldMessage(unknown: readonly string[]): string {
  const shown = unknown.map((name) => `{{${name}}}`).join(", ");
  const noun = unknown.length === 1 ? "merge field" : "merge fields";
  return `Unknown ${noun} ${shown}. Use only ${mergeFieldList()}.`;
}

// ---------------------------------------------------------------------------------------------
// Template form input
// ---------------------------------------------------------------------------------------------

export const TEMPLATE_NAME_MAX_LENGTH = 100;
export const TEMPLATE_SUBJECT_MAX_LENGTH = 200;
export const TEMPLATE_BODY_MAX_LENGTH = 10000;

export type TemplateField = "name" | "subject" | "body";
export type TemplateFieldErrors = Partial<Record<TemplateField, string>>;
export type TemplateInput = { name: string; subject: string; body: string };

/** Line endings as typed in a browser textarea ("\r\n") are stored as "\n". */
function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

const templateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a name for the template.")
    .max(TEMPLATE_NAME_MAX_LENGTH, `Use at most ${TEMPLATE_NAME_MAX_LENGTH} characters.`),
  subject: z
    .string()
    .trim()
    .min(1, "Enter a subject.")
    .max(TEMPLATE_SUBJECT_MAX_LENGTH, `Use at most ${TEMPLATE_SUBJECT_MAX_LENGTH} characters.`)
    .refine((value) => !/[\r\n]/.test(value), "The subject must be one line."),
  body: z
    .string()
    .transform(normalizeNewlines)
    .pipe(
      z
        .string()
        .trim()
        .min(1, "Enter the email text.")
        .max(TEMPLATE_BODY_MAX_LENGTH, `Use at most ${TEMPLATE_BODY_MAX_LENGTH.toLocaleString("en-PH")} characters.`),
    ),
});

/** Validates a template form on the server, including unknown merge fields in subject and body. */
export function parseTemplateInput(
  values: Record<string, unknown>,
): { ok: true; data: TemplateInput } | { ok: false; errors: TemplateFieldErrors } {
  const parsed = templateSchema.safeParse({
    name: typeof values.name === "string" ? values.name : "",
    subject: typeof values.subject === "string" ? values.subject : "",
    body: typeof values.body === "string" ? values.body : "",
  });
  const errors: TemplateFieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as TemplateField;
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }
  for (const field of ["subject", "body"] as const) {
    const unknown = findUnknownMergeFields(parsed.data[field]);
    if (unknown.length > 0) errors[field] = unknownMergeFieldMessage(unknown);
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, data: parsed.data };
}

/** Postgres unique violation on email_templates_org_name_key. */
export function isTemplateNameTakenError(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

// ---------------------------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------------------------

/** Templates, sending and announcements: owners and admins of the org. */
export function canManageCommunications(access: string | null | undefined): boolean {
  return access === "owner" || access === "admin";
}

/** The outbox viewer: owners, admins and platform admins (read-only). Never treasurers or members. */
export function canViewOutbox(access: string | null | undefined): boolean {
  return canManageCommunications(access) || access === "platform_admin";
}
