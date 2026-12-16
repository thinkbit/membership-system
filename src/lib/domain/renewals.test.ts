import { describe, expect, it } from "vitest";

import {
  canRunRenewals,
  canViewRenewals,
  daysLeftLabel,
  daysUntil,
  isDueForRenewal,
  manilaToday,
  milestoneDate,
  nextReminder,
  parseRenewalRunResult,
  planRenewalRun,
  reminderMilestone,
  renewalPeriodEnd,
  renewalPeriodStart,
  renewalRunErrorMessage,
  runSummary,
  type PlanInvoice,
  type PlanMember,
  type PlanReminder,
  type RenewalPlan,
} from "./renewals";

function member(id: string, expires_on: string | null, overrides: Partial<PlanMember> = {}): PlanMember {
  return { id, status: "active", expires_on, levelPeriod: "year", dues_centavos: 120_000, ...overrides };
}

/** Applies a plan the way the database does, so the next plan sees what was created. */
function apply(
  state: { invoices: PlanInvoice[]; reminders: PlanReminder[] },
  plan: RenewalPlan,
): { invoices: PlanInvoice[]; reminders: PlanReminder[] } {
  return {
    invoices: [
      ...state.invoices,
      ...plan.invoices.map((i) => ({ member_id: i.member_id, period_start: i.period_start, status: "open" as const })),
    ],
    reminders: [
      ...state.reminders,
      ...plan.reminders.map(({ member_id, expires_on, milestone }) => ({ member_id, expires_on, milestone })),
    ],
  };
}

describe("reminderMilestone", () => {
  it("is 30 from 30 down to 8 days, 7 from 7 down to 1 day, 0 on the expiry date", () => {
    expect(reminderMilestone(30)).toBe(30);
    expect(reminderMilestone(8)).toBe(30);
    expect(reminderMilestone(7)).toBe(7);
    expect(reminderMilestone(1)).toBe(7);
    expect(reminderMilestone(0)).toBe(0);
  });

  it("is null outside the 30-day window or for bad input", () => {
    expect(reminderMilestone(31)).toBeNull();
    expect(reminderMilestone(-1)).toBeNull();
    expect(reminderMilestone(1.5)).toBeNull();
    expect(reminderMilestone(Number.NaN)).toBeNull();
  });

  it("puts each milestone on the right calendar day, across month and year ends", () => {
    expect(milestoneDate("2026-12-31", 30)).toBe("2026-12-01");
    expect(milestoneDate("2026-12-31", 7)).toBe("2026-12-24");
    expect(milestoneDate("2026-12-31", 0)).toBe("2026-12-31");
    expect(milestoneDate("2027-01-05", 7)).toBe("2026-12-29");
    expect(milestoneDate("2028-03-01", 30)).toBe("2028-01-31"); // leap year
  });
});

describe("daysUntil", () => {
  it("counts calendar days, negative once expired", () => {
    expect(daysUntil("2026-12-01", "2026-12-31")).toBe(30);
    expect(daysUntil("2026-12-31", "2026-12-31")).toBe(0);
    expect(daysUntil("2027-01-01", "2026-12-31")).toBe(-1);
    expect(daysUntil("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("rejects malformed dates", () => {
    expect(() => daysUntil("2026-13-01", "2026-12-31")).toThrow(RangeError);
  });
});

describe("isDueForRenewal (who is due)", () => {
  const today = "2026-12-01";

  it("includes active members expiring today through 30 days from today", () => {
    expect(isDueForRenewal(member("a", "2026-12-01"), today)).toBe(true);
    expect(isDueForRenewal(member("a", "2026-12-31"), today)).toBe(true);
    expect(isDueForRenewal(member("a", "2026-12-15", { levelPeriod: "month" }), today)).toBe(true);
  });

  it("excludes members expiring in 31 days or already expired", () => {
    expect(isDueForRenewal(member("a", "2027-01-01"), today)).toBe(false);
    expect(isDueForRenewal(member("a", "2026-11-30"), today)).toBe(false);
  });

  it("excludes lifetime levels and members without an expiry date", () => {
    expect(isDueForRenewal(member("a", "2026-12-10", { levelPeriod: "lifetime" }), today)).toBe(false);
    expect(isDueForRenewal(member("a", null), today)).toBe(false);
  });

  it.each(["archived", "suspended", "grace", "lapsed", "pending_payment", "applied", "rejected"] as const)(
    "excludes %s members",
    (status) => {
      expect(isDueForRenewal(member("a", "2026-12-10", { status }), today)).toBe(false);
    },
  );
});

describe("renewal period", () => {
  it("starts the day after expiry, across year ends", () => {
    expect(renewalPeriodStart("2026-12-31")).toBe("2027-01-01");
    expect(renewalPeriodStart("2028-02-28")).toBe("2028-02-29");
  });

  it("ends 31 December for calendar-year orgs and after one year for anniversary orgs", () => {
    expect(renewalPeriodEnd("2027-01-01", "year", "calendar")).toBe("2027-12-31");
    expect(renewalPeriodEnd("2027-03-15", "year", "anniversary")).toBe("2028-03-14");
    expect(renewalPeriodEnd("2028-02-29", "year", "anniversary")).toBe("2029-02-27");
  });

  it("ends one month later for monthly levels (Postgres month arithmetic)", () => {
    expect(renewalPeriodEnd("2027-01-15", "month", "calendar")).toBe("2027-02-14");
    expect(renewalPeriodEnd("2027-12-01", "month", "anniversary")).toBe("2027-12-31");
    expect(renewalPeriodEnd("2027-01-31", "month", "anniversary")).toBe("2027-02-27");
  });

  it("has no end for lifetime", () => {
    expect(renewalPeriodEnd("2027-01-01", "lifetime", "calendar")).toBeNull();
  });
});

describe("planRenewalRun", () => {
  const empty = { invoices: [] as PlanInvoice[], reminders: [] as PlanReminder[] };

  it("creates one invoice and one reminder per due member, and nothing for the others", () => {
    const plan = planRenewalRun({
      today: "2026-12-01",
      membershipYear: "calendar",
      ...empty,
      members: [
        member("due30", "2026-12-31"),
        member("due7", "2026-12-08", { levelPeriod: "month", dues_centavos: 10_050 }),
        member("due0", "2026-12-01"),
        member("far", "2027-01-01"),
        member("life", "2026-12-08", { levelPeriod: "lifetime" }),
        member("archived", "2026-12-08", { status: "archived" }),
        member("suspended", "2026-12-08", { status: "suspended" }),
      ],
    });

    expect(plan.invoices.map((i) => i.member_id)).toEqual(["due30", "due7", "due0"]);
    expect(plan.invoices[0]).toEqual({
      member_id: "due30",
      amount_centavos: 120_000,
      due_on: "2026-12-31",
      period_start: "2027-01-01",
      period_end: "2027-12-31",
    });
    expect(plan.invoices[1]).toMatchObject({ amount_centavos: 10_050, period_start: "2026-12-09", period_end: "2027-01-08" });
    expect(plan.reminders.map((r) => [r.member_id, r.milestone, r.days_left])).toEqual([
      ["due30", 30, 30],
      ["due7", 7, 7],
      ["due0", 0, 0],
    ]);
  });

  it("is idempotent: a second run on the same day plans nothing", () => {
    const input = {
      today: "2026-12-01",
      membershipYear: "anniversary" as const,
      members: [member("a", "2026-12-31"), member("b", "2026-12-08"), member("c", "2026-12-01")],
    };
    const first = planRenewalRun({ ...input, ...empty });
    expect(first.invoices).toHaveLength(3);
    expect(first.reminders).toHaveLength(3);

    const second = planRenewalRun({ ...input, ...apply(empty, first) });
    expect(second).toEqual({ invoices: [], reminders: [] });
  });

  it("sends exactly the 30, 7 and 0-day reminders when run every day, with one invoice", () => {
    const m = member("a", "2026-12-31");
    let state = empty;
    const sent: [string, number][] = [];
    let invoices = 0;
    for (let day = "2026-11-20"; day <= "2027-01-05"; day = addOne(day)) {
      // Running twice a day changes nothing.
      for (let i = 0; i < 2; i++) {
        const plan = planRenewalRun({ today: day, membershipYear: "calendar", members: [m], ...state });
        invoices += plan.invoices.length;
        sent.push(...plan.reminders.map((r) => [day, r.milestone] as [string, number]));
        state = apply(state, plan);
      }
    }
    expect(invoices).toBe(1);
    expect(sent).toEqual([
      ["2026-12-01", 30],
      ["2026-12-24", 7],
      ["2026-12-31", 0],
    ]);
  });

  it("after a missed day sends the milestone that was due once, never an overtaken one", () => {
    const m = member("a", "2026-12-31");
    // First run 25 days before expiry: the 30-day reminder (late).
    const late = planRenewalRun({ today: "2026-12-06", membershipYear: "calendar", members: [m], ...empty });
    expect(late.reminders.map((r) => r.milestone)).toEqual([30]);
    // First run 5 days before expiry: only the 7-day reminder.
    const later = planRenewalRun({ today: "2026-12-26", membershipYear: "calendar", members: [m], ...empty });
    expect(later.reminders.map((r) => r.milestone)).toEqual([7]);
  });

  it("does not re-issue a voided or waived renewal, and stops reminders once it is not open", () => {
    const members = [member("void", "2026-12-31"), member("waived", "2026-12-31"), member("paid", "2026-12-31")];
    const invoices: PlanInvoice[] = [
      { member_id: "void", period_start: "2027-01-01", status: "void" },
      { member_id: "waived", period_start: "2027-01-01", status: "waived" },
      { member_id: "paid", period_start: "2027-01-01", status: "paid" },
    ];
    const plan = planRenewalRun({ today: "2026-12-24", membershipYear: "calendar", members, invoices, reminders: [] });
    expect(plan).toEqual({ invoices: [], reminders: [] });
  });

  it("uses a replacement invoice over the voided one for the same period", () => {
    const invoices: PlanInvoice[] = [
      { member_id: "a", period_start: "2027-01-01", status: "void" },
      { member_id: "a", period_start: "2027-01-01", status: "open" },
    ];
    const plan = planRenewalRun({
      today: "2026-12-24",
      membershipYear: "calendar",
      members: [member("a", "2026-12-31")],
      invoices,
      reminders: [],
    });
    expect(plan.invoices).toEqual([]);
    expect(plan.reminders.map((r) => r.milestone)).toEqual([7]);
  });

  it("gives a member whose expiry moved a fresh set of reminders for the new date", () => {
    const reminders: PlanReminder[] = [{ member_id: "a", expires_on: "2026-12-31", milestone: 30 }];
    const plan = planRenewalRun({
      today: "2027-12-01",
      membershipYear: "calendar",
      members: [member("a", "2027-12-31")],
      invoices: [],
      reminders,
    });
    expect(plan.reminders.map((r) => [r.expires_on, r.milestone])).toEqual([["2027-12-31", 30]]);
  });
});

describe("Manila dates", () => {
  it("31 December 00:30 in Manila (30 December 16:30 UTC) is already the day-0 day", () => {
    const today = manilaToday(new Date("2026-12-30T16:30:00Z"));
    expect(today).toBe("2026-12-31");
    const plan = planRenewalRun({
      today,
      membershipYear: "calendar",
      members: [member("a", "2026-12-31")],
      invoices: [{ member_id: "a", period_start: "2027-01-01", status: "open" }],
      reminders: [
        { member_id: "a", expires_on: "2026-12-31", milestone: 30 },
        { member_id: "a", expires_on: "2026-12-31", milestone: 7 },
      ],
    });
    expect(plan.reminders.map((r) => r.milestone)).toEqual([0]);
  });

  it("30 December 23:59 in Manila is still 1 day before (no day-0 reminder yet)", () => {
    const today = manilaToday(new Date("2026-12-30T15:59:00Z"));
    expect(today).toBe("2026-12-30");
    expect(reminderMilestone(daysUntil(today, "2026-12-31"))).toBe(7);
  });
});

describe("nextReminder", () => {
  it("shows the next milestone date ahead", () => {
    expect(nextReminder("2026-11-20", "2026-12-31", [])).toEqual({ milestone: 30, on: "2026-12-01" });
    expect(nextReminder("2026-12-01", "2026-12-31", [30])).toEqual({ milestone: 7, on: "2026-12-24" });
    expect(nextReminder("2026-12-24", "2026-12-31", [30, 7])).toEqual({ milestone: 0, on: "2026-12-31" });
  });

  it("shows a due-but-unsent milestone as today and skips overtaken ones", () => {
    expect(nextReminder("2026-12-06", "2026-12-31", [])).toEqual({ milestone: 30, on: "2026-12-06" });
    expect(nextReminder("2026-12-26", "2026-12-31", [])).toEqual({ milestone: 7, on: "2026-12-26" });
  });

  it("is null when everything was sent or the date has passed", () => {
    expect(nextReminder("2026-12-31", "2026-12-31", [30, 7, 0])).toBeNull();
    expect(nextReminder("2027-01-01", "2026-12-31", [])).toBeNull();
  });
});

describe("access", () => {
  it("lets owners, admins and treasurers run; platform admins only view; members neither", () => {
    for (const role of ["owner", "admin", "treasurer"]) {
      expect(canRunRenewals(role)).toBe(true);
      expect(canViewRenewals(role)).toBe(true);
    }
    expect(canRunRenewals("platform_admin")).toBe(false);
    expect(canViewRenewals("platform_admin")).toBe(true);
    expect(canRunRenewals("member")).toBe(false);
    expect(canViewRenewals("member")).toBe(false);
    expect(canViewRenewals(null)).toBe(false);
  });
});

describe("run results and messages", () => {
  it("parses the database result and rejects other shapes", () => {
    const ok = { org_id: "x", run_id: "y", run_on: "2026-12-10", invoices_created: 2, reminders_queued: 3, failures: 0 };
    expect(parseRenewalRunResult(ok)).toEqual({ run_on: "2026-12-10", invoices_created: 2, reminders_queued: 3, moved_to_grace: 0, lapsed: 0, failures: 0 });
    expect(parseRenewalRunResult({ ...ok, invoices_created: -1 })).toBeNull();
    expect(parseRenewalRunResult(null)).toBeNull();
  });

  it("summarises a run in plain words", () => {
    expect(
      runSummary({ run_on: "2026-12-10", invoices_created: 1, reminders_queued: 2, failures: 0 }, (d) => `<${d}>`),
    ).toBe("Renewals for <2026-12-10>: 1 renewal invoice created, 2 reminders queued.");
    expect(
      runSummary({ run_on: "2026-12-10", invoices_created: 0, reminders_queued: 0, failures: 0 }, (d) => `<${d}>`),
    ).toMatch(/nothing new to do/);
    expect(
      runSummary({ run_on: "2026-12-10", invoices_created: 0, reminders_queued: 1, failures: 1 }, (d) => `<${d}>`),
    ).toBe("Renewals for <2026-12-10>: 0 renewal invoices created, 1 reminder queued, 1 member skipped after an error.");
  });

  it("counts members moved to grace and lapsed (MEM-07-2)", () => {
    const base = { run_on: "2026-12-10", invoices_created: 0, reminders_queued: 0, failures: 0 };
    expect(runSummary({ ...base, moved_to_grace: 2, lapsed: 1 }, (d) => `<${d}>`)).toBe(
      "Renewals for <2026-12-10>: 0 renewal invoices created, 0 reminders queued, 2 members moved to grace, 1 member lapsed.",
    );
    expect(runSummary({ ...base, moved_to_grace: 0, lapsed: 0 }, (d) => `<${d}>`)).toMatch(/nothing new to do/);
    expect(parseRenewalRunResult({ ...base, invoices_created: 1 })).toMatchObject({ moved_to_grace: 0, lapsed: 0 });
  });

  it("never shows raw database errors", () => {
    expect(renewalRunErrorMessage({ code: "42501" })).toMatch(/owners, admins and treasurers/);
    expect(renewalRunErrorMessage({ code: "XX000" })).toBe("We could not run renewals. Please try again.");
  });

  it("labels days left", () => {
    expect(daysLeftLabel(0)).toBe("Expires today");
    expect(daysLeftLabel(1)).toBe("Expires tomorrow");
    expect(daysLeftLabel(12)).toBe("Expires in 12 days");
  });
});

function addOne(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
