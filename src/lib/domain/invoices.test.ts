import { describe, expect, it } from "vitest";

import {
  canIssueInvoices,
  canViewOrgInvoices,
  findPeriodConflict,
  issueInvoiceErrorMessage,
  lastRejectedPayment,
  normalizeReferenceNo,
  parseIssueInvoice,
  parseSubmitPayment,
  paymentProofPath,
  pendingPayment,
  PROOF_MAX_BYTES,
  submitPaymentErrorMessage,
  validateProofFile,
  type ExistingInvoice,
  type IssueInvoiceValues,
} from "./invoices";
import { formatPhp } from "./money";

const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "c0000000-0000-4000-8000-000000000001";
const OTHER = "c0000000-0000-4000-8000-000000000002";

describe("access", () => {
  it.each(["owner", "admin", "treasurer"])("%s may issue invoices", (role) => {
    expect(canIssueInvoices(role)).toBe(true);
    expect(canViewOrgInvoices(role)).toBe(true);
  });

  it("platform admins only view; members and strangers do neither", () => {
    expect(canIssueInvoices("platform_admin")).toBe(false);
    expect(canViewOrgInvoices("platform_admin")).toBe(true);
    for (const access of ["member", null, undefined, ""]) {
      expect(canIssueInvoices(access)).toBe(false);
      expect(canViewOrgInvoices(access)).toBe(false);
    }
  });
});

describe("findPeriodConflict (one invoice per member per period)", () => {
  const base: ExistingInvoice = { invoice_no: "INV-00007", member_id: MEMBER, period_start: "2027-01-01", status: "open" };

  it.each(["open", "paid"])("an %s invoice for the same member and period blocks a second one", (status) => {
    expect(findPeriodConflict([{ ...base, status }], MEMBER, "2027-01-01")).toEqual({ ...base, status });
  });

  it.each(["void", "waived"])("a %s invoice does not block", (status) => {
    expect(findPeriodConflict([{ ...base, status }], MEMBER, "2027-01-01")).toBeNull();
  });

  it("another period or another member does not block", () => {
    expect(findPeriodConflict([base], MEMBER, "2028-01-01")).toBeNull();
    expect(findPeriodConflict([base], OTHER, "2027-01-01")).toBeNull();
  });

  it("invoices without a period never conflict", () => {
    expect(findPeriodConflict([{ ...base, period_start: null }], MEMBER, "2027-01-01")).toBeNull();
    expect(findPeriodConflict([base], MEMBER, null)).toBeNull();
  });

  it("finds the live one among void and waived invoices", () => {
    const list = [
      { ...base, invoice_no: "INV-00001", status: "void" },
      { ...base, invoice_no: "INV-00002", status: "waived" },
      { ...base, invoice_no: "INV-00003", status: "paid" },
    ];
    expect(findPeriodConflict(list, MEMBER, "2027-01-01")?.invoice_no).toBe("INV-00003");
  });

  it("the database refusal (23505) becomes a clear message naming the invoice", () => {
    expect(issueInvoiceErrorMessage({ code: "23505", hint: "duplicate_period", details: "INV-00007" })).toEqual({
      message: "This member already has invoice INV-00007 for this period. Void or waive it before issuing a new one.",
    });
    expect(issueInvoiceErrorMessage({ code: "23505" }).message).toMatch(/already has an invoice for this period/);
  });
});

describe("parseIssueInvoice", () => {
  const valid: IssueInvoiceValues = {
    member_id: MEMBER,
    amount: "₱1,250.50",
    due_on: "2027-01-15",
    period_start: "2027-01-01",
    period_end: "2027-12-31",
  };

  it("saves ₱1,250.50 as 125050 centavos", () => {
    const result = parseIssueInvoice(valid);
    expect(result.ok && result.data.amount).toBe(125050);
    expect(result.ok && formatPhp(result.data.amount)).toBe("₱1,250.50");
  });

  it.each([
    ["1250.50", 125050],
    ["1,250.5", 125050],
    ["PHP 1250", 125000],
    ["0.01", 1],
    ["1,000,000.00", 100_000_000],
  ])("parses amount %j as %i centavos", (amount, centavos) => {
    const result = parseIssueInvoice({ ...valid, amount });
    expect(result.ok && result.data.amount).toBe(centavos);
  });

  it.each([
    ["", "Enter the amount."],
    ["abc", "Enter an amount in pesos, such as 1,250.50."],
    ["1,250.505", "Enter an amount in pesos, such as 1,250.50."],
    ["-5", "Enter an amount in pesos, such as 1,250.50."],
    ["0", "The amount must be more than ₱0.00."],
    ["1,000,000.01", "The amount can be at most ₱1,000,000.00."],
  ])("rejects amount %j", (amount, message) => {
    expect(parseIssueInvoice({ ...valid, amount })).toEqual({ ok: false, errors: { amount: message } });
  });

  it("allows an open-ended period", () => {
    const result = parseIssueInvoice({ ...valid, period_end: "" });
    expect(result.ok && result.data.period_end).toBeNull();
  });

  it("rejects a bad member id, bad dates and a period that ends before it starts", () => {
    expect(parseIssueInvoice({ ...valid, member_id: "x" })).toEqual({ ok: false, errors: { member_id: "Choose a member." } });
    expect(parseIssueInvoice({ ...valid, due_on: "2027-02-30" })).toEqual({ ok: false, errors: { due_on: "Enter a valid date." } });
    expect(parseIssueInvoice({ ...valid, period_start: "" })).toEqual({
      ok: false,
      errors: { period_start: "Enter a valid date." },
    });
    expect(parseIssueInvoice({ ...valid, period_end: "2026-12-31" })).toEqual({
      ok: false,
      errors: { period_end: "The period cannot end before it starts." },
    });
  });

  it("maps other database errors to fields", () => {
    expect(issueInvoiceErrorMessage({ code: "42501" }).message).toMatch(/Only owners, admins and treasurers/);
    expect(issueInvoiceErrorMessage({ code: "22023", hint: "member_not_billable" }).field).toBe("member_id");
    expect(issueInvoiceErrorMessage({ code: "P0002", hint: "member_not_found" }).field).toBe("member_id");
    expect(issueInvoiceErrorMessage({ code: "XX000" }).message).toBe("We could not issue the invoice. Please try again.");
  });
});

describe("payment proof", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

  it("accepts PNG screenshots and PDFs by their bytes", () => {
    expect(validateProofFile({ size: png.length }, png)).toBeNull();
    expect(validateProofFile({ size: pdf.length }, pdf)).toBeNull();
  });

  it("rejects empty, oversized and unknown files", () => {
    expect(validateProofFile({ size: 0 }, new Uint8Array())).toMatch(/Choose/);
    expect(validateProofFile({ size: PROOF_MAX_BYTES + 1 }, png)).toBe("The file must be 5 MB or smaller.");
    expect(validateProofFile({ size: 4 }, new Uint8Array([1, 2, 3, 4]))).toMatch(/JPG or PNG screenshot, or a PDF/);
  });

  it("stores proofs under <org_id>/<member_id>/<file>", () => {
    expect(paymentProofPath(ORG, MEMBER, "abc-123", "image/png")).toBe(`${ORG}/${MEMBER}/abc-123.png`);
    expect(paymentProofPath(ORG, MEMBER, "abc", "application/pdf")).toBe(`${ORG}/${MEMBER}/abc.pdf`);
    expect(() => paymentProofPath("x", MEMBER, "abc", "image/png")).toThrow(RangeError);
    expect(() => paymentProofPath(ORG, MEMBER, "../x", "image/png")).toThrow(RangeError);
  });
});

describe("parseSubmitPayment", () => {
  const valid = { invoice_id: MEMBER, method: "gcash", reference_no: " 1234 5678 90123 " };

  it("normalises the reference number", () => {
    expect(normalizeReferenceNo(" bdo-ab 12 ")).toBe("BDO-AB12");
    const result = parseSubmitPayment(valid);
    expect(result).toEqual({ ok: true, data: { invoice_id: MEMBER, method: "gcash", reference_no: "1234567890123" } });
  });

  it("accepts bank transfers", () => {
    expect(parseSubmitPayment({ ...valid, method: "bank" }).ok).toBe(true);
  });

  it("rejects cash, missing and malformed references", () => {
    expect(parseSubmitPayment({ ...valid, method: "cash" })).toEqual({
      ok: false,
      errors: { method: "Choose GCash or bank transfer." },
    });
    expect(parseSubmitPayment({ ...valid, reference_no: "  " })).toEqual({
      ok: false,
      errors: { reference_no: "Enter the reference number from your GCash or bank receipt." },
    });
    for (const reference_no of ["ab!", "123", "x".repeat(41)]) {
      expect(parseSubmitPayment({ ...valid, reference_no }).ok).toBe(false);
    }
  });

  it("maps database refusals to clear messages", () => {
    expect(submitPaymentErrorMessage({ code: "23505", hint: "reference_used" }).field).toBe("reference_no");
    expect(submitPaymentErrorMessage({ code: "55000", hint: "payment_pending" }).message).toMatch(/already sent a proof/);
    expect(submitPaymentErrorMessage({ code: "55000", hint: "invoice_not_open" }).message).toMatch(/no longer open/);
    expect(submitPaymentErrorMessage({ code: "22023", hint: "invalid_proof" }).field).toBe("proof");
    expect(submitPaymentErrorMessage(null).message).toBe("We could not submit your payment. Please try again.");
  });
});

describe("pendingPayment / lastRejectedPayment", () => {
  const rejected = { status: "rejected", created_at: "2027-01-02T00:00:00Z" };
  const pending = { status: "pending", created_at: "2027-01-03T00:00:00Z" };

  it("finds the pending payment the member is waiting on", () => {
    expect(pendingPayment([rejected, pending])).toBe(pending);
    expect(pendingPayment([rejected])).toBeNull();
  });

  it("reports a rejection only when it is the latest payment", () => {
    expect(lastRejectedPayment([rejected])).toBe(rejected);
    expect(lastRejectedPayment([rejected, pending])).toBeNull();
    expect(lastRejectedPayment([])).toBeNull();
  });
});
