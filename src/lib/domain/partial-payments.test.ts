import { describe, expect, it } from "vitest";

import { submitPaymentErrorMessage } from "./invoices";
import { balanceFromDetail, confirmOutcome, invoiceBalance, parsePaymentAmount } from "./partial-payments";
import { reviewPaymentErrorMessage } from "./payments";

/*
 * MEM-06-5: partial payments. Balances are integer centavos; the same rules run in
 * membership.submit_payment() / confirm_payment() (supabase/tests/dues_payments_stretch.test.sql).
 */

describe("invoiceBalance", () => {
  it("counts only confirmed payments", () => {
    expect(
      invoiceBalance(100000, [
        { status: "confirmed", amountCentavos: 30000 },
        { status: "pending", amountCentavos: 70000 },
        { status: "rejected", amountCentavos: 100000 },
      ]),
    ).toEqual({ amountCentavos: 100000, paidCentavos: 30000, balanceCentavos: 70000, partlyPaid: true });
  });

  it("is exact to the centavo (no floating point)", () => {
    // ₱0.10 + ₱0.20 would be 0.30000000000000004 in pesos.
    const b = invoiceBalance(125050, [
      { status: "confirmed", amountCentavos: 10 },
      { status: "confirmed", amountCentavos: 20 },
      { status: "confirmed", amountCentavos: 33333 },
    ]);
    expect(b.paidCentavos).toBe(33363);
    expect(b.balanceCentavos).toBe(91687);
    expect(Number.isInteger(b.balanceCentavos)).toBe(true);
  });

  it("has a zero balance and is not 'partly paid' when fully paid", () => {
    expect(
      invoiceBalance(50000, [
        { status: "confirmed", amountCentavos: 20000 },
        { status: "confirmed", amountCentavos: 30000 },
      ]),
    ).toEqual({ amountCentavos: 50000, paidCentavos: 50000, balanceCentavos: 0, partlyPaid: false });
  });

  it("is not 'partly paid' with no confirmed payment", () => {
    expect(invoiceBalance(50000, [])).toEqual({ amountCentavos: 50000, paidCentavos: 0, balanceCentavos: 50000, partlyPaid: false });
  });

  it("never shows a negative balance (old over-payments)", () => {
    expect(invoiceBalance(50000, [{ status: "confirmed", amountCentavos: 60000 }]).balanceCentavos).toBe(0);
  });
});

describe("confirmOutcome", () => {
  it("keeps the invoice open while a balance remains", () => {
    expect(confirmOutcome(100000, 0, 30000)).toEqual({ kind: "partial", paidCentavos: 30000, balanceCentavos: 70000 });
    expect(confirmOutcome(100000, 30000, 69999)).toEqual({ kind: "partial", paidCentavos: 99999, balanceCentavos: 1 });
  });

  it("marks it paid when the payments reach the invoice amount", () => {
    expect(confirmOutcome(100000, 30000, 70000)).toEqual({ kind: "paid", paidCentavos: 100000, balanceCentavos: 0 });
    expect(confirmOutcome(50000, 0, 50000)).toEqual({ kind: "paid", paidCentavos: 50000, balanceCentavos: 0 });
  });

  it("refuses a payment above the balance, by even one centavo", () => {
    expect(confirmOutcome(100000, 30000, 70001)).toEqual({ kind: "exceeds", paidCentavos: 30000, balanceCentavos: 70000 });
  });
});

describe("parsePaymentAmount", () => {
  it("defaults to the whole balance when empty", () => {
    expect(parsePaymentAmount("", 70000)).toEqual({ ok: true, centavos: 70000 });
    expect(parsePaymentAmount("   ", 70000)).toEqual({ ok: true, centavos: 70000 });
  });

  it("reads pesos into centavos", () => {
    expect(parsePaymentAmount("300", 70000)).toEqual({ ok: true, centavos: 30000 });
    expect(parsePaymentAmount("₱1,250.50", 200000)).toEqual({ ok: true, centavos: 125050 });
    expect(parsePaymentAmount("0.01", 70000)).toEqual({ ok: true, centavos: 1 });
    expect(parsePaymentAmount("700.00", 70000)).toEqual({ ok: true, centavos: 70000 });
  });

  it("refuses more than the balance with the balance in ₱", () => {
    expect(parsePaymentAmount("700.01", 70000)).toEqual({
      ok: false,
      message: "The payment is more than the balance of ₱700.00. Enter ₱700.00 or less.",
    });
  });

  it("refuses zero, negatives, three decimals and text", () => {
    expect(parsePaymentAmount("0", 70000)).toMatchObject({ ok: false, message: "The amount must be at least ₱0.01." });
    expect(parsePaymentAmount("-5", 70000)).toMatchObject({ ok: false });
    expect(parsePaymentAmount("1.005", 70000)).toMatchObject({ ok: false });
    expect(parsePaymentAmount("abc", 70000)).toMatchObject({ ok: false });
  });

  it("refuses a payment when nothing is left", () => {
    expect(parsePaymentAmount("", 0)).toMatchObject({ ok: false });
  });
});

describe("balance errors from the database", () => {
  it("reads the balance from the error detail", () => {
    expect(balanceFromDetail("70000")).toBe(70000);
    expect(balanceFromDetail("abc")).toBeNull();
    expect(balanceFromDetail(null)).toBeNull();
  });

  it("puts the member's refusal on the amount field", () => {
    expect(submitPaymentErrorMessage({ code: "22023", hint: "amount_exceeds_balance", details: "70000" })).toEqual({
      field: "amount",
      message: "The payment is more than the balance of ₱700.00. Enter ₱700.00 or less.",
    });
    expect(submitPaymentErrorMessage({ code: "22023", hint: "invalid_amount" })).toEqual({
      field: "amount",
      message: "The amount must be at least ₱0.01.",
    });
  });

  it("tells the officer to reject a payment above the balance", () => {
    expect(reviewPaymentErrorMessage({ code: "22023", hint: "amount_exceeds_balance", details: "40000" }).message).toBe(
      "The payment is more than the balance of ₱400.00. Enter ₱400.00 or less. Reject it so the member can send the right amount.",
    );
  });
});
