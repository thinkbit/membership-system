import { describe, expect, it } from "vitest";

import { membershipAfterPayment, type CoveredPeriod, type MembershipDates } from "./payments";

/*
 * MEM-06-3: the expiry extension after a confirmed (or waived) payment, per level period.
 * membershipAfterPayment() mirrors membership.membership_after_payment(); the same cases run in
 * SQL in supabase/tests/dues_payments_security.test.sql (section "expiry").
 *
 * The invoices below are shaped as the app issues them: a first invoice starts on the approval day
 * and a renewal invoice starts the day after the current expiry (MEM-07). Dates are Manila days.
 */

const TODAY = "2026-12-11";

const period = (
  levelPeriod: CoveredPeriod["levelPeriod"],
  periodStart: string | null,
  periodEnd: string | null,
  membershipYear: CoveredPeriod["membershipYear"] = "anniversary",
): CoveredPeriod => ({ levelPeriod, periodStart, periodEnd, membershipYear });

const newMember: MembershipDates = { status: "pending_payment", joinedOn: null, expiresOn: null };
const after = (member: MembershipDates, covered: CoveredPeriod, today = TODAY) => membershipAfterPayment(member, covered, today);

describe("yearly level", () => {
  it("first payment, anniversary year: active for one year less a day from the start", () => {
    expect(after(newMember, period("year", TODAY, null))).toEqual({ status: "active", joinedOn: TODAY, expiresOn: "2027-12-10" });
  });

  it("first payment, calendar year: active until 31 December of the start year", () => {
    expect(after(newMember, period("year", TODAY, null, "calendar"))).toEqual({
      status: "active",
      joinedOn: TODAY,
      expiresOn: "2026-12-31",
    });
  });

  it("renewal of an active member: the expiry moves one year on", () => {
    const member: MembershipDates = { status: "active", joinedOn: "2024-01-15", expiresOn: "2027-01-14" };
    expect(after(member, period("year", "2027-01-15", null))).toEqual({ ...member, expiresOn: "2028-01-14" });
  });

  it("renewal for a calendar-year org: 31 December of the next year", () => {
    const member: MembershipDates = { status: "active", joinedOn: "2024-03-01", expiresOn: "2026-12-31" };
    expect(after(member, period("year", "2027-01-01", null, "calendar")).expiresOn).toBe("2027-12-31");
  });

  it("the invoice's own period end wins over the computed one", () => {
    expect(after(newMember, period("year", TODAY, "2027-06-30")).expiresOn).toBe("2027-06-30");
  });

  it("a member in grace is reactivated", () => {
    const member: MembershipDates = { status: "grace", joinedOn: "2024-12-01", expiresOn: "2026-11-30" };
    expect(after(member, period("year", "2026-12-01", null))).toEqual({ ...member, status: "active", expiresOn: "2027-11-30" });
  });

  it("a leap day start ends on 27 February (one year less a day, as in SQL)", () => {
    expect(after(newMember, period("year", "2028-02-29", null), "2028-02-29").expiresOn).toBe("2029-02-27");
  });
});

describe("monthly level", () => {
  it("first payment: active for one month less a day", () => {
    expect(after(newMember, period("month", TODAY, null))).toEqual({ status: "active", joinedOn: TODAY, expiresOn: "2027-01-10" });
  });

  it("renewal of an active member: the expiry moves one month on", () => {
    const member: MembershipDates = { status: "active", joinedOn: "2026-10-01", expiresOn: "2026-12-31" };
    expect(after(member, period("month", "2027-01-01", null)).expiresOn).toBe("2027-01-31");
  });

  it("a start on the 31st of a month before a short month (same as Postgres interval '1 month')", () => {
    expect(after(newMember, period("month", "2027-01-31", null), "2027-01-31").expiresOn).toBe("2027-02-27");
  });

  it("a lapsed monthly member who pays for the current month is active again", () => {
    const member: MembershipDates = { status: "lapsed", joinedOn: "2026-01-01", expiresOn: "2026-10-31" };
    expect(after(member, period("month", TODAY, null))).toEqual({ ...member, status: "active", expiresOn: "2027-01-10" });
  });
});

describe("lifetime level", () => {
  it("first payment: active with no expiry", () => {
    expect(after(newMember, period("lifetime", TODAY, null))).toEqual({ status: "active", joinedOn: TODAY, expiresOn: null });
  });

  // Fix (MEM-06-3): a lifetime member used to get the invoice's period end as an expiry date.
  it("an invoice with a period end does not give a lifetime member an expiry", () => {
    expect(after(newMember, period("lifetime", TODAY, "2027-12-10"))).toEqual({ status: "active", joinedOn: TODAY, expiresOn: null });
  });

  it("an active lifetime member keeps no expiry", () => {
    const member: MembershipDates = { status: "active", joinedOn: "2020-01-01", expiresOn: null };
    expect(after(member, period("lifetime", "2027-01-01", "2027-12-31"))).toEqual(member);
  });

  it("a member who moves to a lifetime level loses their old expiry", () => {
    const member: MembershipDates = { status: "lapsed", joinedOn: "2020-01-01", expiresOn: "2025-12-31" };
    expect(after(member, period("lifetime", TODAY, null))).toEqual({ status: "active", joinedOn: "2020-01-01", expiresOn: null });
  });
});

describe("applied once", () => {
  // Confirming twice is refused by confirm_payment(); even if the same period were applied again,
  // the rule is idempotent: the expiry does not move a second time.
  it.each([
    ["year", "2027-01-15", null],
    ["month", "2027-01-15", null],
    ["year", "2027-01-15", "2027-12-31"],
    ["lifetime", "2027-01-15", null],
  ] as const)("applying the same %s invoice (%s..%s) twice gives the same result", (levelPeriod, start, end) => {
    const member: MembershipDates = { status: "active", joinedOn: "2024-01-15", expiresOn: "2027-01-14" };
    const once = after(member, period(levelPeriod, start, end));
    expect(after(once, period(levelPeriod, start, end))).toEqual(once);
  });
});
