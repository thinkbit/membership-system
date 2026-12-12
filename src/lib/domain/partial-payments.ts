import { formatPhp, parsePhp } from "./money";

/**
 * Partial payments (MEM-06-5). A member may pay an invoice in parts: each payment is at most the
 * remaining balance, and the invoice becomes paid (and the membership is extended) only when the
 * confirmed payments reach the invoice amount. The database enforces the same rules
 * (membership.submit_payment(), confirm_payment() and the payments_guard_balance trigger in
 * supabase/migrations/20261211021532_dues_payments_stretch.sql). Money is integer centavos.
 */

export type PaymentAmount = { status: string; amountCentavos: number };

export type InvoiceBalance = {
  amountCentavos: number;
  /** Sum of the confirmed payments. */
  paidCentavos: number;
  /** What is still owed (never below zero). */
  balanceCentavos: number;
  /** Some, but not all, of the invoice is paid. */
  partlyPaid: boolean;
};

/** Amount paid (confirmed payments only) and balance of an invoice. */
export function invoiceBalance(amountCentavos: number, payments: readonly PaymentAmount[]): InvoiceBalance {
  const paidCentavos = payments
    .filter((p) => p.status === "confirmed")
    .reduce((sum, p) => sum + p.amountCentavos, 0);
  const balanceCentavos = Math.max(amountCentavos - paidCentavos, 0);
  return { amountCentavos, paidCentavos, balanceCentavos, partlyPaid: paidCentavos > 0 && balanceCentavos > 0 };
}

export type ConfirmOutcome =
  | { kind: "paid"; paidCentavos: number; balanceCentavos: 0 }
  | { kind: "partial"; paidCentavos: number; balanceCentavos: number }
  | { kind: "exceeds"; paidCentavos: number; balanceCentavos: number };

/**
 * What confirming a payment does: "paid" when it settles the balance, "partial" when a balance
 * remains (the invoice stays open), "exceeds" when it is more than the balance (refused).
 * `paidCentavos` / `balanceCentavos` are after confirming (or, for "exceeds", the current values).
 */
export function confirmOutcome(invoiceAmountCentavos: number, paidCentavos: number, paymentCentavos: number): ConfirmOutcome {
  const balance = invoiceAmountCentavos - paidCentavos;
  if (paymentCentavos > balance) return { kind: "exceeds", paidCentavos, balanceCentavos: Math.max(balance, 0) };
  const paid = paidCentavos + paymentCentavos;
  return paid === invoiceAmountCentavos
    ? { kind: "paid", paidCentavos: paid, balanceCentavos: 0 }
    : { kind: "partial", paidCentavos: paid, balanceCentavos: invoiceAmountCentavos - paid };
}

/** The payment-is-larger-than-the-balance message. */
export function exceedsBalanceMessage(balanceCentavos: number): string {
  return `The payment is more than the balance of ${formatPhp(balanceCentavos)}. Enter ${formatPhp(balanceCentavos)} or less.`;
}

/**
 * The amount a member typed for a payment, in centavos. Empty means the whole balance.
 * Refuses anything that is not a peso amount, below ₱0.01 or above the balance.
 */
export function parsePaymentAmount(
  value: string,
  balanceCentavos: number,
): { ok: true; centavos: number } | { ok: false; message: string } {
  const trimmed = value.trim();
  if (trimmed === "") {
    return balanceCentavos > 0
      ? { ok: true, centavos: balanceCentavos }
      : { ok: false, message: "This invoice has nothing left to pay." };
  }
  const centavos = parsePhp(trimmed);
  if (centavos === null) return { ok: false, message: "Enter the amount in pesos, such as 500 or 1,250.50." };
  if (centavos < 1) return { ok: false, message: "The amount must be at least ₱0.01." };
  if (centavos > balanceCentavos) return { ok: false, message: exceedsBalanceMessage(balanceCentavos) };
  return { ok: true, centavos };
}

/** Balance in centavos from a database error's detail (amount_exceeds_balance), or null. */
export function balanceFromDetail(details: string | null | undefined): number | null {
  if (!details || !/^\d+$/.test(details)) return null;
  const n = Number(details);
  return Number.isSafeInteger(n) ? n : null;
}
