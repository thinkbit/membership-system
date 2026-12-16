import { z } from "zod";

import { isIsoDate, IMPORT_BATCH_MAX_LENGTH, IMPORT_EMAIL_MAX_LENGTH, IMPORT_NAME_MAX_LENGTH } from "./member-import";
import { canTransition, MEMBER_STATUS_LABELS, MEMBER_STATUSES, type MemberStatus } from "./member-status";

/**
 * Who may change what on a member record (MEM-05-2), and the server-side checks for the edit
 * forms. The database enforces the same split (members_guard_update, update_member_membership).
 *   owner, admin: name, email, level, batch, status and dates
 *   treasurer:    status and dates only
 *   platform admin and everyone else: nothing (read-only)
 */

export function canEditMemberDetails(access: string | null | undefined): boolean {
  return access === "owner" || access === "admin";
}

export function canEditMemberStatus(access: string | null | undefined): boolean {
  return access === "owner" || access === "admin" || access === "treasurer";
}

/** Import and export. Import writes members (owners/admins); export reads them (all officers). */
export function canImportMembers(access: string | null | undefined): boolean {
  return canEditMemberDetails(access);
}

export function canExportMembers(access: string | null | undefined): boolean {
  return canEditMemberStatus(access);
}

export const STATUS_REASON_MAX_LENGTH = 500;

export type DetailsField = "full_name" | "email" | "level_id" | "batch";
export type DetailsFieldErrors = Partial<Record<DetailsField, string>>;
export type DetailsInput = { full_name: string; email: string; level_id: string; batch: string | null };

const detailsSchema = z.object({
  full_name: z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(1, "Enter the member's name.")
        .max(IMPORT_NAME_MAX_LENGTH, `Use at most ${IMPORT_NAME_MAX_LENGTH} characters.`),
    ),
  email: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(1, "Enter the member's email address.")
        .max(IMPORT_EMAIL_MAX_LENGTH, "This email address is too long.")
        .pipe(z.email("Enter a valid email address, like name@example.com.")),
    ),
  level_id: z.uuid("Choose a level."),
  batch: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(IMPORT_BATCH_MAX_LENGTH, `Use at most ${IMPORT_BATCH_MAX_LENGTH} characters.`))
    .transform((v) => (v === "" ? null : v)),
});

export type DetailsParseResult = { ok: true; data: DetailsInput } | { ok: false; errors: DetailsFieldErrors };

export function parseMemberDetails(values: Record<DetailsField, unknown>): DetailsParseResult {
  const parsed = detailsSchema.safeParse({
    full_name: typeof values.full_name === "string" ? values.full_name : "",
    email: typeof values.email === "string" ? values.email : "",
    level_id: typeof values.level_id === "string" ? values.level_id : "",
    batch: typeof values.batch === "string" ? values.batch : "",
  });
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: DetailsFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as DetailsField;
    if (!errors[field]) errors[field] = issue.message;
  }
  return { ok: false, errors };
}

export type StatusField = "status" | "reason" | "joined_on" | "expires_on";
export type StatusFieldErrors = Partial<Record<StatusField, string>>;
export type StatusInput = {
  status: MemberStatus;
  reason: string | null;
  joined_on: string | null;
  expires_on: string | null;
};

const optionalDate = (label: string) =>
  z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v === "" || isIsoDate(v), `Enter the ${label} as a date, like 2026-01-31.`)
    .transform((v) => (v === "" ? null : v));

const statusSchema = z.object({
  status: z.enum(MEMBER_STATUSES, "Choose a status."),
  reason: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(STATUS_REASON_MAX_LENGTH, `Use at most ${STATUS_REASON_MAX_LENGTH} characters.`))
    .transform((v) => (v === "" ? null : v)),
  joined_on: optionalDate("joined date"),
  expires_on: optionalDate("expiry date"),
});

export type StatusParseResult = { ok: true; data: StatusInput } | { ok: false; errors: StatusFieldErrors };

/**
 * Checks the status and dates form against the member's current status: the new status must be
 * the same or an allowed next step, a status change needs a reason, and the expiry date cannot be
 * before the joined date.
 */
export function parseMemberStatusChange(values: Record<StatusField, unknown>, current: MemberStatus): StatusParseResult {
  const parsed = statusSchema.safeParse({
    status: values.status,
    reason: typeof values.reason === "string" ? values.reason : "",
    joined_on: typeof values.joined_on === "string" ? values.joined_on : "",
    expires_on: typeof values.expires_on === "string" ? values.expires_on : "",
  });
  const errors: StatusFieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as StatusField;
      if (!errors[field]) errors[field] = issue.message;
    }
    return { ok: false, errors };
  }

  const data = parsed.data;
  if (data.status !== current) {
    if (!canTransition(current, data.status)) {
      errors.status = invalidTransitionMessage(current, data.status);
    } else if (!data.reason) {
      errors.reason = "Say why the status changes. It is kept in the status history.";
    }
  }
  if (data.joined_on && data.expires_on && data.expires_on < data.joined_on) {
    errors.expires_on = "The expiry date cannot be before the joined date.";
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, data };
}

export function invalidTransitionMessage(from: MemberStatus, to: MemberStatus): string {
  return `A member who is ${MEMBER_STATUS_LABELS[from].toLowerCase()} cannot be moved to ${MEMBER_STATUS_LABELS[to].toLowerCase()}.`;
}
