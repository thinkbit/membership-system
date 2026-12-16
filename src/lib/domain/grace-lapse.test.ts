import { describe, expect, it } from "vitest";

import { addDays } from "./dashboard";
import {
  applyStatusChanges,
  graceDaysLeft,
  graceEndedReason,
  graceEndsOn,
  graceLapseChanges,
  graceLeftLabel,
  graceStartedReason,
  lapsesOn,
  membershipAfterRenewalPayment,
  orgGraceDays,
  paymentReasonSuffix,
  planGraceLapse,
  type GraceCandidate,
} from "./grace-lapse";
import { canTransition } from "./member-status";
import type { CoveredPeriod, MembershipDates } from "./payments";

const TODAY = "2026-12-15";

function member(
  id: string,
  status: GraceCandidate["status"],
  expires_on: string | null,
  levelPeriod: GraceCandidate["levelPeriod"] = "year",
): GraceCandidate {
  return { id, status, expires_on, levelPeriod };
}

describe("grace days per org", () => {
  it("reads the org setting and falls back to 30", () => {
    expect(orgGraceDays({ grace_days: 15 })).toBe(15);
    expect(orgGraceDays({ grace_days: 0 })).toBe(0);
    expect(orgGraceDays({})).toBe(30);
    expect(orgGraceDays(null)).toBe(30);
    expect(orgGraceDays({ grace_days: "15" })).toBe(30);
    expect(orgGraceDays({ grace_days: -1 })).toBe(30);
    expect(orgGraceDays({ grace_days: 1.5 })).toBe(30);
    expect(orgGraceDays({ grace_days: 900 })).toBe(365);
  });

  it("grace ends expiry + grace days, across month and year ends (same as membership.grace_ends_on)", () => {
    expect(graceEndsOn("2026-01-31", 30)).toBe("2026-03-02");
    expect(graceEndsOn("2027-12-15", 30)).toBe("2028-01-14");
    expect(graceEndsOn("2028-02-28", 1)).toBe("2028-02-29");
    expect(graceEndsOn("2026-12-31", 0)).toBe("2026-12-31");
    expect(lapsesOn("2026-12-31", 0)).toBe("2027-01-01");
    expect(lapsesOn("2026-11-30", 15)).toBe("2026-12-16");
  });

  it("counts the grace days left including today", () => {
    expect(graceDaysLeft("2026-12-01", "2026-11-30", 30)).toBe(30);
    expect(graceDaysLeft("2026-12-30", "2026-11-30", 30)).toBe(1);
    expect(graceDaysLeft("2026-12-31", "2026-11-30", 30)).toBe(0);
    expect(graceDaysLeft("2027-02-01", "2026-11-30", 30)).toBe(0);
    expect(graceLeftLabel(30)).toBe("30 grace days left");
    expect(graceLeftLabel(1)).toBe("Last grace day");
    expect(graceLeftLabel(0)).toBe("Lapses today");
  });
});

describe("grace and lapse step", () => {
  it("moves an active member to grace the day after expiry, with a reason", () => {
    expect(graceLapseChanges(member("a", "active", "2026-12-14"), 30, TODAY)).toEqual([
      {
        member_id: "a",
        from: "active",
        to: "grace",
        reason: "Grace period started: renewal not paid by the expiry date, 14 Dec 2026",
      },
    ]);
  });

  it("does nothing on or before the expiry date", () => {
    expect(graceLapseChanges(member("a", "active", TODAY), 30, TODAY)).toEqual([]);
    expect(graceLapseChanges(member("a", "active", "2027-01-01"), 30, TODAY)).toEqual([]);
  });

  it("keeps a member in grace through the last grace day and lapses them the next day", () => {
    const expiresOn = "2026-11-15";
    expect(graceLapseChanges(member("g", "grace", expiresOn), 30, "2026-12-15")).toEqual([]);
    expect(graceLapseChanges(member("g", "grace", expiresOn), 30, "2026-12-16")).toEqual([
      {
        member_id: "g",
        from: "grace",
        to: "lapsed",
        reason: "Grace period ended: renewal not paid within 30 days after the expiry date, 15 Nov 2026",
      },
    ]);
  });

  it("moves a far-overdue active member through grace to lapsed in one run (never active -> lapsed)", () => {
    const changes = graceLapseChanges(member("o", "active", "2026-10-01"), 30, TODAY);
    expect(changes.map((c) => `${c.from}>${c.to}`)).toEqual(["active>grace", "grace>lapsed"]);
    for (const c of changes) expect(canTransition(c.from, c.to)).toBe(true);
  });

  it("lapses the day after expiry when the org has no grace period", () => {
    expect(graceLapseChanges(member("z", "active", "2026-12-14"), 0, TODAY).map((c) => c.to)).toEqual([
      "grace",
      "lapsed",
    ]);
    expect(graceLapseChanges(member("z", "active", TODAY), 0, TODAY)).toEqual([]);
  });

  it.each(["lapsed", "suspended", "archived", "pending_payment", "applied", "rejected"] as const)(
    "never moves a %s member",
    (status) => {
      expect(graceLapseChanges(member("x", status, "2020-01-01"), 30, TODAY)).toEqual([]);
    },
  );

  it("never moves lifetime levels or members without an expiry", () => {
    expect(graceLapseChanges(member("l", "active", "2020-01-01", "lifetime"), 30, TODAY)).toEqual([]);
    expect(graceLapseChanges(member("n", "active", null), 30, TODAY)).toEqual([]);
  });

  it("changing one org's grace days from 30 to 15 lapses its members earlier; other orgs are unaffected", () => {
    const day20 = member("p", "grace", addDays(TODAY, -20));
    const otherOrg = member("q", "grace", addDays(TODAY, -20));
    expect(planGraceLapse([day20], 30, TODAY)).toEqual([]);
    expect(planGraceLapse([day20], 15, TODAY).map((c) => c.to)).toEqual(["lapsed"]);
    expect(planGraceLapse([otherOrg], 30, TODAY)).toEqual([]);
  });

  it("running twice on the same day changes nothing the second time", () => {
    const members = [
      member("a", "active", "2026-12-14"),
      member("b", "active", "2026-09-01"),
      member("c", "grace", "2026-11-01"),
      member("d", "grace", "2026-12-01"),
      member("e", "active", "2027-01-15"),
    ];
    const first = planGraceLapse(members, 30, TODAY);
    expect(first.map((c) => `${c.member_id}:${c.to}`)).toEqual(["a:grace", "b:grace", "b:lapsed", "c:lapsed"]);
    const after = applyStatusChanges(members, first);
    expect(after.map((m) => m.status)).toEqual(["grace", "lapsed", "lapsed", "grace", "active"]);
    expect(planGraceLapse(after, 30, TODAY)).toEqual([]);
  });

  it("a daily walk: active, grace the day after expiry, lapsed the day after the grace ends", () => {
    let members = [member("w", "active", "2030-06-30")];
    const seen: string[] = [];
    for (let day = "2030-06-28"; day <= "2030-07-20"; day = addDays(day, 1)) {
      const changes = planGraceLapse(members, 15, day);
      for (const c of changes) seen.push(`${day} ${c.from}>${c.to}`);
      members = applyStatusChanges(members, changes);
      expect(planGraceLapse(members, 15, day)).toEqual([]);
    }
    expect(seen).toEqual(["2030-07-01 active>grace", "2030-07-16 grace>lapsed"]);
  });

  it("uses the same reason text as the database", () => {
    expect(graceStartedReason("2026-12-14T00:00:00Z")).toBe("Grace period started: renewal not paid by the expiry date, 14 Dec 2026");
    expect(graceEndedReason(15, "2026-11-25")).toBe(
      "Grace period ended: renewal not paid within 15 days after the expiry date, 25 Nov 2026",
    );
    expect(graceEndedReason(1, "2026-11-25")).toBe("Grace period ended: renewal not paid within 1 day after the expiry date, 25 Nov 2026");
    expect(graceEndedReason(0, "2026-12-31")).toBe(
      "Grace period ended: renewal not paid by the expiry date, 31 Dec 2026 (no grace period)",
    );
    // Plain words only: no ISO dates or status codes in the history.
    expect(graceStartedReason("2026-12-31")).not.toMatch(/\d{4}-\d{2}-\d{2}|_/);
  });
});

describe("reinstatement on a renewal payment", () => {
  const yearly = (periodStart: string | null, periodEnd: string | null): CoveredPeriod => ({
    periodStart,
    periodEnd,
    levelPeriod: "year",
    membershipYear: "anniversary",
  });
  const monthly = (periodStart: string | null, periodEnd: string | null): CoveredPeriod => ({
    periodStart,
    periodEnd,
    levelPeriod: "month",
    membershipYear: "anniversary",
  });

  it("a member in grace who pays is active with the renewal period's end as the new expiry", () => {
    const m: MembershipDates = {
      status: "grace",
      joinedOn: "2020-01-01",
      expiresOn: "2026-12-12",
    };
    expect(membershipAfterRenewalPayment(m, yearly("2026-12-13", "2027-12-12"), TODAY)).toEqual({
      status: "active",
      joinedOn: "2020-01-01",
      expiresOn: "2027-12-12",
    });
  });

  it("a lapsed member who pays their renewal is reinstated with a new expiry", () => {
    const m: MembershipDates = {
      status: "lapsed",
      joinedOn: "2020-01-01",
      expiresOn: "2026-10-16",
    };
    expect(membershipAfterRenewalPayment(m, yearly("2026-10-17", "2027-10-16"), TODAY)).toEqual({
      status: "active",
      joinedOn: "2020-01-01",
      expiresOn: "2027-10-16",
    });
  });

  it("a lapsed monthly member whose renewal month is already over restarts today", () => {
    const m: MembershipDates = {
      status: "lapsed",
      joinedOn: "2020-01-01",
      expiresOn: "2026-10-31",
    };
    expect(membershipAfterRenewalPayment(m, monthly("2026-11-01", "2026-11-30"), TODAY)).toEqual({
      status: "active",
      joinedOn: "2020-01-01",
      expiresOn: "2027-01-14",
    });
  });

  it("an old back-invoice that is not the renewal keeps the MEM-06 rule (no reactivation)", () => {
    const m: MembershipDates = {
      status: "lapsed",
      joinedOn: "2020-01-01",
      expiresOn: "2024-12-31",
    };
    expect(membershipAfterRenewalPayment(m, yearly("2024-01-01", "2024-12-31"), TODAY)).toEqual(m);
  });

  it("does not change active, suspended or lifetime members beyond the MEM-06 rule", () => {
    const active: MembershipDates = {
      status: "active",
      joinedOn: "2020-01-01",
      expiresOn: "2026-12-31",
    };
    expect(membershipAfterRenewalPayment(active, yearly("2027-01-01", "2027-12-31"), TODAY).expiresOn).toBe(
      "2027-12-31",
    );
    const suspended: MembershipDates = {
      status: "suspended",
      joinedOn: "2020-01-01",
      expiresOn: "2025-12-31",
    };
    expect(membershipAfterRenewalPayment(suspended, yearly("2026-01-01", "2026-12-31"), TODAY).status).toBe(
      "suspended",
    );
  });

  it("labels the status history reason", () => {
    expect(paymentReasonSuffix("grace", "active")).toBe(" (renewed during grace period)");
    expect(paymentReasonSuffix("lapsed", "active")).toBe(" (reinstated after lapse)");
    expect(paymentReasonSuffix("pending_payment", "active")).toBe("");
    expect(paymentReasonSuffix("lapsed", "lapsed")).toBe("");
  });
});
