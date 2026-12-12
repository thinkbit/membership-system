import { z } from "zod";

import type { IsoDate } from "./dashboard";
import { isUuid } from "./member-portal";
import type { MemberStatus } from "./member-status";
import type { MembershipYear } from "./organization-settings";
import { balanceFromDetail, exceedsBalanceMessage } from "./partial-payments";
import { renewalPeriodEnd, type LevelPeriod } from "./renewals";

/**
 * Dues & payments, Complete (MEM-06-2): the officer side. Treasurers, admins and owners confirm or
 * reject members' proofs and waive invoices; a confirmed payment marks the invoice paid, extends
 * the membership and gets a receipt. The database does the work (membership.confirm_payment(),
 * reject_payment() and waive_invoice() in
 * supabase/migrations/20261211010808_dues_payments_complete.sql); these rules give the screens
 * their messages and the "what confirming will do" preview. All dates are Manila calendar days.
 */

// ---------------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------------

/** Who confirms, rejects and waives: org owners, admins and treasurers. */
export const PAYMENT_REVIEWER_ROLES = ["owner", "admin", "treasurer"] as const;

export function canReviewPayments(access: string | null | undefined): boolean {
  return PAYMENT_REVIEWER_ROLES.some((role) => role === access);
}

/** Who opens the Payments screen: the reviewers, plus platform admins read-only. */
export function canViewPayments(access: string | null | undefined): boolean {
  return canReviewPayments(access) || access === "platform_admin";
}

// ---------------------------------------------------------------------------------------------
// Membership after a paid (or waived) invoice. Mirrors membership.membership_after_payment().
// ---------------------------------------------------------------------------------------------

export type MembershipDates = {
  status: MemberStatus;
  joinedOn: IsoDate | null;
  expiresOn: IsoDate | null;
};

export type CoveredPeriod = {
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  levelPeriod: LevelPeriod;
  membershipYear: MembershipYear;
};

const CHANGEABLE: readonly MemberStatus[] = ["pending_payment", "active", "grace", "lapsed", "suspended"];
const ACTIVATED: readonly MemberStatus[] = ["pending_payment", "grace", "lapsed"];

/**
 * The member after a paid or waived invoice:
 *  - only pending_payment, active, grace, lapsed and suspended members change;
 *  - the period covered ends on the invoice's period end, or one level period from its start (or
 *    today) when it has none; a lifetime level never expires (no expiry, whatever the period end);
 *  - the expiry moves to that end, never earlier than it already is;
 *  - an empty join date becomes the earlier of today and the period start;
 *  - pending_payment, grace and lapsed become active when the new expiry is today or later.
 */
export function membershipAfterPayment(member: MembershipDates, period: CoveredPeriod, today: IsoDate): MembershipDates {
  if (!CHANGEABLE.includes(member.status)) return { ...member };

  const start = period.periodStart ?? today;
  let expiresOn = member.expiresOn;
  // MEM-06-3: a lifetime level has no expiry, even when the invoice carries a period end.
  if (period.levelPeriod === "lifetime") {
    expiresOn = null;
  } else {
    const end = period.periodEnd ?? renewalPeriodEnd(start, period.levelPeriod, period.membershipYear);
    if (end) expiresOn = !member.expiresOn || end > member.expiresOn ? end : member.expiresOn;
  }

  const joinedOn = member.joinedOn ?? (today < start ? today : start);
  if (expiresOn && expiresOn < joinedOn) expiresOn = member.expiresOn;

  const status: MemberStatus =
    ACTIVATED.includes(member.status) && (!expiresOn || expiresOn >= today) ? "active" : member.status;
  return { status, joinedOn, expiresOn };
}

// ---------------------------------------------------------------------------------------------
// Reasons (reject / waive)
// ---------------------------------------------------------------------------------------------

export const REASON_MIN = 3;
export const REASON_MAX = 500;

export const reasonSchema = z
  .string()
  .trim()
  .min(1, "Enter a reason.")
  .min(REASON_MIN, `Use at least ${REASON_MIN} characters.`)
  .max(REASON_MAX, `Use at most ${REASON_MAX} characters.`);

export const reviewPaymentSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirm"), payment_id: z.string().refine(isUuid, "Payment not found.") }),
  z.object({
    decision: z.literal("reject"),
    payment_id: z.string().refine(isUuid, "Payment not found."),
    reason: reasonSchema,
  }),
]);

export type ReviewPaymentInput = z.output<typeof reviewPaymentSchema>;

export const waiveInvoiceSchema = z.object({
  invoice_id: z.string().refine(isUuid, "Invoice not found."),
  reason: reasonSchema,
});

export type WaiveInvoiceInput = z.output<typeof waiveInvoiceSchema>;

/** First message per field, for useActionState forms. */
export function fieldErrors<K extends string>(error: z.ZodError): Partial<Record<K, string>> {
  const errors: Partial<Record<K, string>> = {};
  for (const issue of error.issues) {
    const key = issue.path[0] as K | undefined;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Error messages
// ---------------------------------------------------------------------------------------------

type RpcError = { code?: string; hint?: string | null; details?: string | null } | null | undefined;

const ALREADY: Record<string, string> = { confirmed: "confirmed", rejected: "rejected" };

/** Message (and field) for a confirm_payment() / reject_payment() error. */
export function reviewPaymentErrorMessage(error: RpcError): { field?: "reason"; message: string } {
  switch (error?.hint) {
    case "payment_not_found":
      return { message: "This payment was not found in your organization." };
    case "payment_not_pending":
      return {
        message: `This payment was already ${ALREADY[error.details ?? ""] ?? "reviewed"}. Reload the page to see the latest queue.`,
      };
    case "invoice_not_open":
      return { message: "The invoice is no longer open (it was paid, waived or voided), so this payment cannot be confirmed." };
    case "invalid_reason":
      return { field: "reason", message: `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.` };
    // MEM-06-5: a payment can be at most the invoice's remaining balance.
    case "amount_exceeds_balance": {
      const balance = balanceFromDetail(error.details);
      return {
        message: `${balance === null ? "This payment is more than the invoice's balance." : exceedsBalanceMessage(balance)} Reject it so the member can send the right amount.`,
      };
    }
  }
  if (error?.code === "42501") return { message: "Only owners, admins and treasurers can review payments." };
  return { message: "We could not save the review. Please try again." };
}

/** Message (and field) for a waive_invoice() error. */
export function waiveInvoiceErrorMessage(error: RpcError): { field?: "reason"; message: string } {
  switch (error?.hint) {
    case "invoice_not_found":
      return { message: "This invoice was not found in your organization." };
    case "invoice_not_open":
      return { message: "Only open invoices can be waived. Reload the page to see its current status." };
    case "payment_pending":
      return { message: "A payment proof for this invoice is waiting for review. Confirm or reject it first." };
    case "invalid_reason":
      return { field: "reason", message: `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.` };
  }
  if (error?.code === "42501") return { message: "Only owners, admins and treasurers can waive invoices." };
  return { message: "We could not waive the invoice. Please try again." };
}

// ---------------------------------------------------------------------------------------------
// RPC results
// ---------------------------------------------------------------------------------------------

export type ConfirmPaymentResult = {
  invoiceNo: string;
  /** MEM-06-5: "open" after a partial payment, "paid" once the balance is settled. */
  invoiceStatus: "open" | "paid" | null;
  paidCentavos: number | null;
  balanceCentavos: number | null;
  receiptId: string;
  receiptNo: string;
  memberStatus: string | null;
  expiresOn: IsoDate | null;
};

export function parseConfirmPaymentResult(data: unknown): ConfirmPaymentResult | null {
  const parsed = z
    .object({
      invoice_no: z.string(),
      invoice_status: z.enum(["open", "paid"]).nullish(),
      paid_centavos: z.number().int().nullish(),
      balance_centavos: z.number().int().nullish(),
      receipt_id: z.string(),
      receipt_no: z.string(),
      member_status: z.string().nullish(),
      expires_on: z.string().nullish(),
    })
    .safeParse(data);
  if (!parsed.success) return null;
  return {
    invoiceNo: parsed.data.invoice_no,
    invoiceStatus: parsed.data.invoice_status ?? null,
    paidCentavos: parsed.data.paid_centavos ?? null,
    balanceCentavos: parsed.data.balance_centavos ?? null,
    receiptId: parsed.data.receipt_id,
    receiptNo: parsed.data.receipt_no,
    memberStatus: parsed.data.member_status ?? null,
    expiresOn: parsed.data.expires_on ?? null,
  };
}

/** Image proofs are shown inline in the queue; PDFs get a link. */
export function proofKind(path: string | null | undefined): "image" | "pdf" | null {
  if (!path) return null;
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp") return "image";
  return null;
}

/**
 * One sentence for the confirm dialog: what confirming (or waiving) does to the membership.
 * `formatDate` formats an ISO date for display.
 */
export function describeMembershipChange(
  name: string,
  before: MembershipDates,
  after: MembershipDates,
  formatDate: (date: string) => string,
): string {
  const until = after.expiresOn ? ` until ${formatDate(after.expiresOn)}` : " with no expiry date";
  if (after.status === "active" && before.status !== "active") return `${name} becomes active${until}.`;
  if (after.expiresOn !== before.expiresOn) {
    return after.expiresOn
      ? `${name}'s membership is extended to ${formatDate(after.expiresOn)}.`
      : `${name}'s membership no longer expires.`;
  }
  if (!CHANGEABLE.includes(after.status)) return `${name}'s membership is not changed.`;
  return `${name}'s membership dates do not change (already covered${until}).`;
}
