import { z } from "zod";

import { formatPhp } from "@/lib/domain/money";

/**
 * Audit log viewer rules (MEM-02-5). Pure functions: who may open the viewer, how an action and
 * its before/after values are shown, and the "older entries" cursor.
 *
 * Rows come from membership.list_audit_log(). Creating, editing or deleting a level, member,
 * invoice, payment or officer role is logged by a database trigger as `<entity>.create|update|
 * delete` (updates hold only the changed columns); other actions are written with log_audit().
 */

/** Page size of the viewer. */
export const AUDIT_PAGE_SIZE = 50;

/** Only the organization's owner opens the audit log. Admins, treasurers, members: 403. */
export function canViewAuditLog(access: string | null | undefined): boolean {
  return access === "owner";
}

const ENTITY_LABELS: Record<string, string> = {
  membership_level: "Level",
  member: "Member",
  invoice: "Invoice",
  payment: "Payment",
  org_role: "Officer role",
  organization: "Organization",
  application: "Application",
  custom_field: "Join form field",
  renewals: "Renewals",
};

const VERB_LABELS: Record<string, string> = {
  create: "created",
  update: "edited",
  delete: "deleted",
  archive: "archived",
  restore: "restored",
  reorder: "moved",
  approve: "approved",
  approved: "approved",
  auto_approve: "approved automatically",
  reject: "rejected",
  rejected: "rejected",
  run: "run",
};

function humanize(value: string): string {
  const text = value.replace(/[_.:-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

/** "member.update" -> "Member edited", "organization.update_branding" -> "Organization: update branding". */
export function describeAuditAction(action: string): string {
  const dot = action.indexOf(".");
  if (dot === -1) return humanize(action);
  const entity = action.slice(0, dot);
  const verb = action.slice(dot + 1);
  const entityLabel = ENTITY_LABELS[entity] ?? humanize(entity);
  const verbLabel = VERB_LABELS[verb];
  return verbLabel ? `${entityLabel} ${verbLabel}` : `${entityLabel}: ${humanize(verb).toLowerCase()}`;
}

/** Badge style per kind of change. */
export function auditActionKind(action: string): "create" | "update" | "delete" | "other" {
  const verb = action.slice(action.indexOf(".") + 1);
  if (verb === "create") return "create";
  if (verb === "delete") return "delete";
  if (verb === "update") return "update";
  return "other";
}

const FIELD_LABELS: Record<string, string> = {
  dues_centavos: "Dues",
  amount_centavos: "Amount",
  max_members: "Maximum members",
  member_no: "Member no.",
  invoice_no: "Invoice no.",
  reference_no: "Reference no.",
  full_name: "Full name",
  profile_id: "Account",
  level_id: "Level",
  member_id: "Member",
  invoice_id: "Invoice",
  confirmed_by: "Reviewed by",
  confirmed_at: "Reviewed at",
  directory_opt_in: "In directory",
  expires_on: "Expires on",
  joined_on: "Joined on",
  due_on: "Due on",
  period_start: "Period start",
  period_end: "Period end",
  waived_reason: "Waiver reason",
  proof_path: "Proof file",
  consent_at: "Consent given",
};

/** Column name -> label ("dues_centavos" -> "Dues", "grace_days" -> "Grace days"). */
export function auditFieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? humanize(key);
}

/** Bookkeeping columns not shown for a created or deleted row. */
const HIDDEN_FIELDS = new Set(["id", "org_id", "created_at"]);

/** A before/after value as text. Money columns (`*_centavos`) are shown in pesos. */
export function formatAuditValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    return key.endsWith("_centavos") && Number.isInteger(value) ? formatPhp(value) : value.toLocaleString("en-PH");
  }
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length === 0) return "—";
  return JSON.stringify(value);
}

export type AuditChange = { field: string; label: string; before: string; after: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * One line per changed field with its before and after value. For a created row every field is
 * "— → value", for a deleted row "value → —"; for an edit only the fields that changed. Fields
 * keep the order they have in the row (after first, then any only in before).
 */
export function auditChanges(before: unknown, after: unknown): AuditChange[] {
  const b = asRecord(before);
  const a = asRecord(after);
  if (!b && !a) return [];
  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];
  const isCreateOrDelete = !b || !a;
  return keys
    .filter((key) => !(isCreateOrDelete && HIDDEN_FIELDS.has(key)))
    .map((key) => ({
      field: key,
      label: auditFieldLabel(key),
      before: formatAuditValue(key, b?.[key]),
      after: formatAuditValue(key, a?.[key]),
    }))
    .filter((change) => !isCreateOrDelete || change.before !== change.after);
}

/** A timestamp as date and time in Asia/Manila, e.g. "Dec 11, 2026, 8:34 AM". */
export function formatAuditTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  }).format(date);
}

/** Who did it: the actor's name, else their email, else "System" (jobs, auto-approval). */
export function auditActorLabel(row: { actor_id: string | null; actor_name: string | null; actor_email: string | null }): string {
  if (!row.actor_id) return "System";
  return row.actor_name?.trim() || row.actor_email || "Deleted user";
}

export type AuditCursor = { createdAt: string; id: string };

const cursorSchema = z.object({ createdAt: z.iso.datetime({ offset: true }), id: z.uuid() });

/** The "older entries" link value: `<created_at>~<id>`. */
export function encodeAuditCursor(cursor: AuditCursor): string {
  return `${cursor.createdAt}~${cursor.id}`;
}

/** Parses the `before` query parameter; anything malformed means "newest page". */
export function parseAuditCursor(value: unknown): AuditCursor | null {
  if (typeof value !== "string" || value.length > 120) return null;
  const sep = value.lastIndexOf("~");
  if (sep === -1) return null;
  const parsed = cursorSchema.safeParse({ createdAt: value.slice(0, sep), id: value.slice(sep + 1) });
  return parsed.success ? parsed.data : null;
}
