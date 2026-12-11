import { z } from "zod";

import { sniffCustomFieldFileType } from "./custom-field";
import { isUuid } from "./member-portal";
import { formatPhp, parsePhp } from "./money";
import { balanceFromDetail, exceedsBalanceMessage } from "./partial-payments";

/**
 * Dues & payments (MEM-06-1): issuing invoices and submitting GCash or bank-transfer proofs.
 * The database enforces the same rules (membership.issue_invoice() and membership.submit_payment()
 * in supabase/migrations/20261211005621_dues_payments_core.sql); these give the screens clear
 * messages before a round trip. Money is integer centavos everywhere.
 */

// ---------------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------------

/** Who issues invoices: org owners, admins and treasurers. */
export const INVOICE_ISSUER_ROLES = ["owner", "admin", "treasurer"] as const;

export function canIssueInvoices(access: string | null | undefined): boolean {
  return INVOICE_ISSUER_ROLES.some((role) => role === access);
}

/** Who opens the org's Invoices screen: the issuers, plus platform admins read-only. */
export function canViewOrgInvoices(access: string | null | undefined): boolean {
  return canIssueInvoices(access) || access === "platform_admin";
}

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

export const INVOICE_STATUSES = ["open", "paid", "waived", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  open: "Unpaid",
  paid: "Paid",
  waived: "Waived",
  void: "Cancelled",
};

/** Plain words for payment statuses (MEM-06-4), used on every screen of the module. */
export const PAYMENT_STATUS_LABELS = { pending: "Waiting for review", confirmed: "Confirmed", rejected: "Rejected" } as const;
export type PaymentStatus = keyof typeof PAYMENT_STATUS_LABELS;

/** Methods a member can submit (cash is recorded by officers only, MEM-06-2). */
export const MEMBER_PAYMENT_METHODS = ["gcash", "bank"] as const;
export type MemberPaymentMethod = (typeof MEMBER_PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS = { gcash: "GCash", bank: "Bank transfer", cash: "Cash" } as const;

// ---------------------------------------------------------------------------------------------
// One live invoice per member per period
// ---------------------------------------------------------------------------------------------

/** Statuses that "use up" a period: an open or paid invoice blocks a second one. */
export const LIVE_INVOICE_STATUSES: readonly InvoiceStatus[] = ["open", "paid"];

export type ExistingInvoice = {
  invoice_no: string;
  member_id: string;
  period_start: string | null;
  status: string;
};

/**
 * The open or paid invoice that already covers (member, periodStart), or null when a new invoice
 * may be issued. Void and waived invoices never block, and invoices without a period never
 * conflict. Mirrors the unique index invoices_one_live_per_member_period.
 */
export function findPeriodConflict(
  existing: readonly ExistingInvoice[],
  memberId: string,
  periodStart: string | null,
): ExistingInvoice | null {
  if (!periodStart) return null;
  return (
    existing.find(
      (i) =>
        i.member_id === memberId &&
        i.period_start === periodStart &&
        (LIVE_INVOICE_STATUSES as readonly string[]).includes(i.status),
    ) ?? null
  );
}

export function duplicatePeriodMessage(invoiceNo?: string | null): string {
  return invoiceNo
    ? `This member already has invoice ${invoiceNo} for this period. Void or waive it before issuing a new one.`
    : "This member already has an invoice for this period. Void or waive it before issuing a new one.";
}

// ---------------------------------------------------------------------------------------------
// Issue invoice form
// ---------------------------------------------------------------------------------------------

/** Largest single invoice: ₱1,000,000.00 (the database checks the same). */
export const INVOICE_MAX_CENTAVOS = 100_000_000;

const isoDate = z.iso.date({ error: "Enter a valid date." });

export const issueInvoiceSchema = z
  .object({
    member_id: z.string().refine(isUuid, "Choose a member."),
    amount: z
      .string()
      .trim()
      .min(1, "Enter the amount.")
      .transform((value, ctx) => {
        const centavos = parsePhp(value);
        if (centavos === null) {
          ctx.addIssue({ code: "custom", message: "Enter an amount in pesos, such as 1,250.50." });
          return z.NEVER;
        }
        if (centavos <= 0) {
          ctx.addIssue({ code: "custom", message: "The amount must be more than ₱0.00." });
          return z.NEVER;
        }
        if (centavos > INVOICE_MAX_CENTAVOS) {
          ctx.addIssue({ code: "custom", message: `The amount can be at most ${formatPhp(INVOICE_MAX_CENTAVOS)}.` });
          return z.NEVER;
        }
        return centavos;
      }),
    due_on: isoDate,
    period_start: isoDate,
    period_end: z.union([z.literal(""), isoDate]).transform((v) => (v === "" ? null : v)),
  })
  .superRefine((value, ctx) => {
    if (value.period_end && value.period_end < value.period_start) {
      ctx.addIssue({ code: "custom", path: ["period_end"], message: "The period cannot end before it starts." });
    }
  });

export type IssueInvoiceInput = z.output<typeof issueInvoiceSchema>;
export type IssueInvoiceValues = Record<"member_id" | "amount" | "due_on" | "period_start" | "period_end", string>;
export type IssueInvoiceFieldErrors = Partial<Record<keyof IssueInvoiceValues, string>>;

export function parseIssueInvoice(
  values: IssueInvoiceValues,
): { ok: true; data: IssueInvoiceInput } | { ok: false; errors: IssueInvoiceFieldErrors } {
  const parsed = issueInvoiceSchema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: IssueInvoiceFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof IssueInvoiceValues | undefined;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

type RpcError = { code?: string; hint?: string | null; details?: string | null } | null | undefined;

/** Message (and the field it belongs to) for an issue_invoice() error. */
export function issueInvoiceErrorMessage(error: RpcError): { field?: keyof IssueInvoiceValues; message: string } {
  if (error?.code === "23505") return { message: duplicatePeriodMessage(error.details) };
  if (error?.code === "42501") return { message: "Only owners, admins and treasurers of this organization can issue invoices." };
  switch (error?.hint) {
    case "invalid_amount":
      return { field: "amount", message: `Enter an amount from ₱0.01 to ${formatPhp(INVOICE_MAX_CENTAVOS)}.` };
    case "invalid_due_on":
      return { field: "due_on", message: "Enter a valid due date." };
    case "invalid_period":
      return { field: "period_end", message: "The period cannot end before it starts." };
    case "member_not_found":
      return { field: "member_id", message: "That member is not in this organization." };
    case "member_not_billable":
      return { field: "member_id", message: "Applicants, rejected and archived members cannot be invoiced." };
  }
  return { message: "We could not issue the invoice. Please try again." };
}

// ---------------------------------------------------------------------------------------------
// Payment proof
// ---------------------------------------------------------------------------------------------

export const PAYMENT_PROOFS_BUCKET = "payment-proofs";
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
/** JPG, PNG or PDF only (MEM-06-3; the payment-proofs bucket and submit_payment() allow the same). */
export const PROOF_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
} as const;
export type ProofMime = keyof typeof PROOF_TYPES;
export const PROOF_ACCEPT = ".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf";
export const PROOF_TYPE_MESSAGE = "Upload a JPG or PNG screenshot, or a PDF.";

/** The proof file inputs: the main picker (gallery or files) and the phone camera button. */
export const PROOF_FIELDS = ["proof", "proof_camera"] as const;

/**
 * The proof file the member chose (MEM-06-4). The form sends it as `proof`; when the browser
 * cannot move a camera photo into that input it arrives as `proof_camera`. Empty inputs are
 * skipped, so the one the member picked last (the form clears the other) wins.
 */
export function pickProofFile(formData: FormData): File | null {
  for (const field of PROOF_FIELDS) {
    const value = formData.get(field);
    if (value instanceof File && value.size > 0) return value;
  }
  return null;
}

/** Real file type from the first bytes (the browser's type and file name are not trusted). */
export function sniffProofType(bytes: Uint8Array): ProofMime | null {
  const type = sniffCustomFieldFileType(bytes);
  return type !== null && type in PROOF_TYPES ? (type as ProofMime) : null;
}

/** Error message for a proof file, or null when it is acceptable. */
export function validateProofFile(file: { size: number }, bytes: Uint8Array): string | null {
  if (file.size === 0 || bytes.length === 0) return "Choose the screenshot or PDF of your payment.";
  if (file.size > PROOF_MAX_BYTES || bytes.length > PROOF_MAX_BYTES) return "The file must be 5 MB or smaller.";
  if (sniffProofType(bytes) === null) return PROOF_TYPE_MESSAGE;
  return null;
}

/** Object path in payment-proofs: <org_id>/<member_id>/<file>, as the storage policies require. */
export function paymentProofPath(orgId: string, memberId: string, fileId: string, mime: ProofMime): string {
  if (!isUuid(orgId) || !isUuid(memberId)) throw new RangeError("Proof path needs an org id and a member id");
  if (!/^[A-Za-z0-9-]{1,64}$/.test(fileId)) throw new RangeError("Invalid file id");
  return `${orgId}/${memberId}/${fileId}.${PROOF_TYPES[mime]}`;
}

/** "  1234 5678 90123 " -> "1234567890123", "bdo-ab12" -> "BDO-AB12". Same as submit_payment(). */
export function normalizeReferenceNo(value: string): string {
  return value.replace(/\s/g, "").toUpperCase();
}

export const REFERENCE_NO_PATTERN = /^[A-Z0-9-]{4,40}$/;

export const submitPaymentSchema = z.object({
  invoice_id: z.string().refine(isUuid, "Choose an invoice."),
  method: z.enum(MEMBER_PAYMENT_METHODS, { error: "Choose GCash or bank transfer." }),
  reference_no: z
    .string()
    .transform(normalizeReferenceNo)
    .pipe(
      z
        .string()
        .min(1, "Enter the reference number from your GCash or bank receipt.")
        .regex(REFERENCE_NO_PATTERN, "Use 4 to 40 letters, digits or dashes, as shown on your receipt."),
    ),
});

export type SubmitPaymentInput = z.output<typeof submitPaymentSchema>;
export type SubmitPaymentValues = Record<"invoice_id" | "method" | "reference_no", string>;
export type SubmitPaymentFieldErrors = Partial<Record<keyof SubmitPaymentValues | "proof" | "amount", string>>;

export function parseSubmitPayment(
  values: SubmitPaymentValues,
): { ok: true; data: SubmitPaymentInput } | { ok: false; errors: SubmitPaymentFieldErrors } {
  const parsed = submitPaymentSchema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: SubmitPaymentFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof SubmitPaymentValues | undefined;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** Message (and field) for a submit_payment() error. */
export function submitPaymentErrorMessage(error: RpcError): { field?: keyof SubmitPaymentFieldErrors; message: string } {
  switch (error?.hint) {
    case "reference_used":
      return { field: "reference_no", message: "This reference number was already used for another payment. Check it and try again." };
    case "invalid_reference":
      return { field: "reference_no", message: "Use 4 to 40 letters, digits or dashes, as shown on your receipt." };
    case "invalid_method":
      return { field: "method", message: "Choose GCash or bank transfer." };
    case "payment_pending":
      return { message: "You already sent a proof for this invoice. Please wait for the treasurer to review it." };
    case "invoice_not_open":
      return { message: "This invoice is no longer open, so it cannot take a payment." };
    case "invoice_not_found":
      return { message: "We could not find this invoice in your account." };
    case "invalid_proof":
      return { field: "proof", message: "We could not attach your file. Please upload it again." };
    case "invalid_proof_type":
      return { field: "proof", message: `${PROOF_TYPE_MESSAGE} The file must be 5 MB or smaller.` };
    // MEM-06-5: partial payments.
    case "amount_exceeds_balance": {
      const balance = balanceFromDetail(error.details);
      return {
        field: "amount",
        message: balance === null ? "The payment is more than the balance of this invoice." : exceedsBalanceMessage(balance),
      };
    }
    case "invalid_amount":
      return { field: "amount", message: "The amount must be at least ₱0.01." };
  }
  return { message: "We could not submit your payment. Please try again." };
}

// ---------------------------------------------------------------------------------------------
// Member view
// ---------------------------------------------------------------------------------------------

export type PaymentSummary = { status: string; created_at: string };

/** The pending payment a member is waiting on (newest), or null when they may submit a proof. */
export function pendingPayment<T extends PaymentSummary>(payments: readonly T[]): T | null {
  return (
    payments
      .filter((p) => p.status === "pending")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}

/** The newest rejected payment, when it is newer than any pending one (to tell the member why the form is back). */
export function lastRejectedPayment<T extends PaymentSummary>(payments: readonly T[]): T | null {
  const sorted = [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return sorted[0]?.status === "rejected" ? sorted[0] : null;
}
