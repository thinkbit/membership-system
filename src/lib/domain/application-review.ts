import { z } from "zod";

import { parseApplicationFilePath } from "@/lib/domain/custom-field";

/**
 * Review queue rules (MEM-04-2). The database function membership.review_application()
 * (supabase/migrations/20261209121939_application_review.sql) enforces the same rules and is the
 * last line of defense; these give the reviewer field errors before a round trip.
 */

export const APPLICATION_STATUSES = ["submitted", "approved", "rejected"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

/** Officers who approve and reject. Treasurers and members cannot open the queue. */
export const APPLICATION_REVIEWER_ROLES = ["owner", "admin"] as const;

export function canReviewApplications(access: string | null | undefined): boolean {
  return APPLICATION_REVIEWER_ROLES.some((role) => role === access);
}

/** Who may open the queue: reviewers, plus platform admins read-only (RLS lets them read). */
export function canViewApplications(access: string | null | undefined): boolean {
  return canReviewApplications(access) || access === "platform_admin";
}

export const REVIEW_NOTE_MAX_LENGTH = 1000;
export const REVIEW_DECISIONS = ["approve", "reject"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const REJECT_NOTE_REQUIRED_MESSAGE = "Add a note saying why the application is rejected. The applicant receives it.";
export const DECISION_INVALID_MESSAGE = "Choose approve or reject.";

export const reviewInputSchema = z
  .object({
    decision: z.enum(REVIEW_DECISIONS, { error: DECISION_INVALID_MESSAGE }),
    notes: z
      .string({ error: "The note must be text." })
      .optional()
      .transform((value) => (value ?? "").trim())
      .pipe(z.string().max(REVIEW_NOTE_MAX_LENGTH, `The note must be at most ${REVIEW_NOTE_MAX_LENGTH} characters.`)),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "reject" && value.notes === "") {
      ctx.addIssue({ code: "custom", path: ["notes"], message: REJECT_NOTE_REQUIRED_MESSAGE });
    }
  });

export type ReviewInput = { decision: ReviewDecision; notes: string | null };
export type ReviewFieldErrors = Partial<Record<"decision" | "notes", string>>;

/** Validates one approve/reject submission. An empty note becomes null. */
export function parseReviewInput(
  input: unknown,
): { ok: true; data: ReviewInput } | { ok: false; errors: ReviewFieldErrors } {
  const parsed = reviewInputSchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, data: { decision: parsed.data.decision, notes: parsed.data.notes || null } };
  }
  const errors: ReviewFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if (key === "decision" || key === "notes") errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

/** Status filter of the queue page (`?status=`). Unknown values show the queue (submitted). */
export function parseQueueStatus(raw: unknown): ApplicationStatus {
  return APPLICATION_STATUSES.find((status) => status === raw) ?? "submitted";
}

/** Message for an error from review_application(). Never shows raw database text except our own. */
export function reviewErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  switch (error?.code) {
    case "AP001":
      return "Someone already decided this application. Reload the page to see the latest queue.";
    case "AP002":
      return REJECT_NOTE_REQUIRED_MESSAGE;
    case "AP003":
      return `The note must be at most ${REVIEW_NOTE_MAX_LENGTH} characters.`;
    case "ML001":
    case "ML002":
      // Our own trigger messages name the level and the limit.
      return error.message ?? "This level cannot take a new member right now.";
    case "23505":
      return "A member with this email address already exists in this organization.";
    case "42501":
      return "You are not allowed to review this application.";
    default:
      return "We could not save the decision. Please try again.";
  }
}

export type ApplicationDecisionResult =
  | { status: "approved"; memberNo: string; invoiceNo: string }
  | { status: "rejected" };

/** Reads the jsonb returned by review_application(). Null when it is not the expected shape. */
export function parseDecisionResult(value: unknown): ApplicationDecisionResult | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.status === "rejected") return { status: "rejected" };
  if (record.status === "approved" && typeof record.member_no === "string" && typeof record.invoice_no === "string") {
    return { status: "approved", memberNo: record.member_no, invoiceNo: record.invoice_no };
  }
  return null;
}

/** Confirmation shown after a decision. */
export function decisionMessage(applicantName: string, result: ApplicationDecisionResult): string {
  return result.status === "approved"
    ? `${applicantName} approved as member ${result.memberNo}. Invoice ${result.invoiceNo} is open and the welcome email is queued.`
    : `${applicantName}'s application was rejected. The email with your note is queued.`;
}

/** One answer as the reviewer sees it. `file` is set for an uploaded file (MEM-04-5). */
export type DescribedAnswer = {
  fieldId: string;
  label: string;
  value: string;
  file?: { extension: "jpg" | "png" | "webp" | "pdf" };
};

const FILE_KIND_LABELS = { jpg: "JPG image", png: "PNG image", webp: "WebP image", pdf: "PDF document" } as const;

/**
 * Answers of an application as label/value pairs for the reviewer, in the form's field order.
 * Answers to fields that no longer exist keep their key as the label. A file field's answer is a
 * storage path; it is described as the kind of file (never shown as the path itself).
 */
export function describeAnswers(
  answers: unknown,
  fields: readonly { id: string; label: string; field_type?: string }[],
): DescribedAnswer[] {
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return [];
  const entries = Object.entries(answers as Record<string, unknown>).filter(
    (entry): entry is [string, string | number | boolean] => ["string", "number", "boolean"].includes(typeof entry[1]),
  );
  const order = new Map(fields.map((field, index) => [field.id, index]));
  const byId = new Map(fields.map((field) => [field.id, field]));
  return entries
    .sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity))
    .map(([key, value]): DescribedAnswer => {
      const field = byId.get(key);
      const path = parseApplicationFilePath(value);
      if (path && path.fieldId === key) {
        return {
          fieldId: key,
          label: field?.label ?? key,
          value: FILE_KIND_LABELS[path.extension],
          file: { extension: path.extension },
        };
      }
      return { fieldId: key, label: field?.label ?? key, value: String(value) };
    });
}
