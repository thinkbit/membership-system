import { describe, expect, it } from "vitest";

import {
  canReviewPayments,
  canViewPayments,
  describeMembershipChange,
  membershipAfterPayment,
  parseConfirmPaymentResult,
  proofKind,
  reviewPaymentErrorMessage,
  reviewPaymentSchema,
  waiveInvoiceErrorMessage,
  waiveInvoiceSchema,
  type CoveredPeriod,
  type MembershipDates,
} from "./payments";

const PAYMENT = "f0000000-0000-4000-8000-000000000001";
const TODAY = "2026-12-11";
const year = (periodStart: string | null, periodEnd: string | null, membershipYear: "calendar" | "anniversary" = "calendar"): CoveredPeriod => ({
  periodStart,
  periodEnd,
  levelPeriod: "year",
  membershipYear,
});

describe("who reviews payments", () => {
  it.each(["owner", "admin", "treasurer"])("a %s confirms, rejects and waives", (role) => {
    expect(canReviewPayments(role)).toBe(true);
    expect(canViewPayments(role)).toBe(true);
  });

  it("a platform admin only looks", () => {
    expect(canReviewPayments("platform_admin")).toBe(false);
    expect(canViewPayments("platform_admin")).toBe(true);
  });

  it.each(["member", null, undefined, ""])("%j cannot see the queue", (access) => {
    expect(canViewPayments(access)).toBe(false);
  });
});

// Same cases as section 8 of supabase/tests/dues_payments_complete.test.sql.
describe("membershipAfterPayment (mirrors membership.membership_after_payment)", () => {
  const run = (member: MembershipDates, period: CoveredPeriod, today = TODAY) => membershipAfterPayment(member, period, today);

  it("grace -> active, expiry = period end", () => {
    expect(
      run({ status: "grace", joinedOn: "2025-01-01", expiresOn: "2026-12-01" }, year("2026-12-02", "2027-12-01", "anniversary")),
    ).toEqual({ status: "active", joinedOn: "2025-01-01", expiresOn: "2027-12-01" });
  });

  it("an active member is extended by the paid period", () => {
    expect(run({ status: "active", joinedOn: "2025-01-01", expiresOn: "2026-12-31" }, year("2027-01-01", "2027-12-31"))).toEqual({
      status: "active",
      joinedOn: "2025-01-01",
      expiresOn: "2027-12-31",
    });
  });

  it("an older period never shortens the expiry", () => {
    expect(run({ status: "active", joinedOn: "2025-01-01", expiresOn: "2028-06-30" }, year("2026-01-01", "2026-12-31"))).toEqual({
      status: "active",
      joinedOn: "2025-01-01",
      expiresOn: "2028-06-30",
    });
  });

  it("a suspended member stays suspended but is extended", () => {
    expect(run({ status: "suspended", joinedOn: "2025-01-01", expiresOn: "2026-12-31" }, year("2027-01-01", "2027-12-31"))).toEqual({
      status: "suspended",
      joinedOn: "2025-01-01",
      expiresOn: "2027-12-31",
    });
  });

  it("pending_payment -> active, joined today, to 31 December for a calendar-year org without a period end", () => {
    expect(run({ status: "pending_payment", joinedOn: null, expiresOn: null }, year(TODAY, null))).toEqual({
      status: "active",
      joinedOn: TODAY,
      expiresOn: "2026-12-31",
    });
  });

  it("an anniversary-year org without a period end gets one year less a day", () => {
    expect(run({ status: "pending_payment", joinedOn: null, expiresOn: null }, year(TODAY, null, "anniversary"))).toEqual({
      status: "active",
      joinedOn: TODAY,
      expiresOn: "2027-12-10",
    });
  });

  it("a monthly level without a period end gets one month", () => {
    expect(
      run({ status: "pending_payment", joinedOn: null, expiresOn: null }, { ...year(TODAY, null), levelPeriod: "month" }),
    ).toEqual({ status: "active", joinedOn: TODAY, expiresOn: "2027-01-10" });
  });

  it("a lifetime level has no expiry", () => {
    expect(
      run({ status: "pending_payment", joinedOn: null, expiresOn: null }, { ...year(TODAY, null), levelPeriod: "lifetime" }),
    ).toEqual({ status: "active", joinedOn: TODAY, expiresOn: null });
  });

  it("an invoice without a period start counts from today", () => {
    expect(run({ status: "lapsed", joinedOn: "2020-01-01", expiresOn: "2024-12-31" }, year(null, null, "anniversary"))).toEqual({
      status: "active",
      joinedOn: "2020-01-01",
      expiresOn: "2027-12-10",
    });
  });

  it("a period that is already over extends the expiry but does not reactivate", () => {
    expect(run({ status: "lapsed", joinedOn: "2020-01-01", expiresOn: "2024-12-31" }, year("2025-01-01", "2025-12-31"))).toEqual({
      status: "lapsed",
      joinedOn: "2020-01-01",
      expiresOn: "2025-12-31",
    });
  });

  it("the join date is the earlier of today and the period start", () => {
    expect(run({ status: "pending_payment", joinedOn: null, expiresOn: null }, year("2026-11-01", "2027-10-31")).joinedOn).toBe(
      "2026-11-01",
    );
    expect(run({ status: "pending_payment", joinedOn: null, expiresOn: null }, year("2027-01-01", "2027-12-31")).joinedOn).toBe(TODAY);
  });

  it("never puts the expiry before the join date", () => {
    expect(run({ status: "active", joinedOn: "2026-06-01", expiresOn: null }, year("2025-01-01", "2025-12-31"))).toEqual({
      status: "active",
      joinedOn: "2026-06-01",
      expiresOn: null,
    });
  });

  it.each(["archived", "applied", "rejected"] as const)("a %s member is unchanged", (status) => {
    const member = { status, joinedOn: "2020-01-01", expiresOn: "2024-12-31" };
    expect(run(member, year("2025-01-01", "2025-12-31"))).toEqual(member);
  });
});

describe("describeMembershipChange", () => {
  const describeIt = (before: MembershipDates, after: MembershipDates) =>
    describeMembershipChange("Ana", before, after, (date) => `[${date}]`);

  it("says when a member becomes active", () => {
    expect(
      describeIt({ status: "lapsed", joinedOn: null, expiresOn: "2025-12-31" }, { status: "active", joinedOn: null, expiresOn: "2027-12-31" }),
    ).toBe("Ana becomes active until [2027-12-31].");
  });

  it("says when the expiry is extended", () => {
    expect(
      describeIt({ status: "active", joinedOn: null, expiresOn: "2026-12-31" }, { status: "active", joinedOn: null, expiresOn: "2027-12-31" }),
    ).toBe("Ana's membership is extended to [2027-12-31].");
  });

  it("says when nothing changes", () => {
    const same: MembershipDates = { status: "active", joinedOn: null, expiresOn: "2028-06-30" };
    expect(describeIt(same, same)).toBe("Ana's membership dates do not change (already covered until [2028-06-30]).");
  });

  it("mentions lifetime memberships", () => {
    expect(
      describeIt({ status: "pending_payment", joinedOn: null, expiresOn: null }, { status: "active", joinedOn: null, expiresOn: null }),
    ).toBe("Ana becomes active with no expiry date.");
  });
});

describe("review and waive input", () => {
  it("confirm needs only a payment id", () => {
    expect(reviewPaymentSchema.safeParse({ decision: "confirm", payment_id: PAYMENT }).success).toBe(true);
    expect(reviewPaymentSchema.safeParse({ decision: "confirm", payment_id: "nope" }).success).toBe(false);
  });

  it("reject needs a trimmed reason of 3 to 500 characters", () => {
    const parse = (reason: string) => reviewPaymentSchema.safeParse({ decision: "reject", payment_id: PAYMENT, reason });
    expect(parse("  ").success).toBe(false);
    expect(parse("no").success).toBe(false);
    expect(parse("x".repeat(501)).success).toBe(false);
    const ok = parse("  Wrong amount  ");
    expect(ok.success && ok.data.decision === "reject" && ok.data.reason).toBe("Wrong amount");
  });

  it("an unknown decision is refused", () => {
    expect(reviewPaymentSchema.safeParse({ decision: "approve", payment_id: PAYMENT }).success).toBe(false);
  });

  it("waiving needs a reason", () => {
    expect(waiveInvoiceSchema.safeParse({ invoice_id: PAYMENT, reason: "" }).success).toBe(false);
    expect(waiveInvoiceSchema.safeParse({ invoice_id: PAYMENT, reason: "Board resolution 12" }).success).toBe(true);
  });
});

describe("error messages", () => {
  it("maps confirm / reject hints", () => {
    expect(reviewPaymentErrorMessage({ hint: "payment_not_pending", details: "confirmed" }).message).toMatch(/already confirmed/);
    expect(reviewPaymentErrorMessage({ hint: "payment_not_pending", details: "rejected" }).message).toMatch(/already rejected/);
    expect(reviewPaymentErrorMessage({ hint: "invoice_not_open" }).message).toMatch(/no longer open/);
    expect(reviewPaymentErrorMessage({ hint: "invalid_reason" })).toEqual({
      field: "reason",
      message: "Give a reason of 3 to 500 characters.",
    });
    expect(reviewPaymentErrorMessage({ hint: "payment_not_found" }).message).toMatch(/not found/);
    expect(reviewPaymentErrorMessage({ code: "XX000" }).message).toMatch(/try again/);
  });

  it("maps waive hints", () => {
    expect(waiveInvoiceErrorMessage({ hint: "payment_pending" }).message).toMatch(/Confirm or reject it first/);
    expect(waiveInvoiceErrorMessage({ hint: "invoice_not_open" }).message).toMatch(/Only open invoices/);
    expect(waiveInvoiceErrorMessage({ hint: "invalid_reason" }).field).toBe("reason");
    expect(waiveInvoiceErrorMessage(null).message).toMatch(/try again/);
  });
});

describe("parseConfirmPaymentResult", () => {
  it("reads the receipt number and membership", () => {
    expect(
      parseConfirmPaymentResult({
        payment_id: PAYMENT,
        invoice_no: "INV-00012",
        receipt_id: PAYMENT,
        receipt_no: "OR-00021",
        member_status: "active",
        expires_on: "2027-12-31",
      }),
    ).toEqual({
      invoiceNo: "INV-00012",
      invoiceStatus: null,
      paidCentavos: null,
      balanceCentavos: null,
      receiptId: PAYMENT,
      receiptNo: "OR-00021",
      memberStatus: "active",
      expiresOn: "2027-12-31",
    });
  });

  it("returns null for anything else", () => {
    expect(parseConfirmPaymentResult(null)).toBeNull();
    expect(parseConfirmPaymentResult({ invoice_no: 1 })).toBeNull();
  });
});

describe("proofKind", () => {
  it.each([
    ["org/member/a.png", "image"],
    ["org/member/a.JPG", "image"],
    ["org/member/a.webp", "image"],
    ["org/member/a.pdf", "pdf"],
    ["org/member/a.exe", null],
    [null, null],
  ] as const)("%j -> %j", (path, kind) => {
    expect(proofKind(path)).toBe(kind);
  });
});
