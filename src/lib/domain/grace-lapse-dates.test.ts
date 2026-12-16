import { describe, expect, it } from "vitest";

import { graceDaysLeft, graceEndsOn, graceLapseChanges, lapsesOn, type GraceCandidate } from "./grace-lapse";

/*
 * MEM-07-3: grace and lapse dates at month ends, the year end, leap years and with 0 grace days.
 * graceEndsOn() is the last grace day (expiry + grace days, the same as membership.grace_ends_on()),
 * lapsesOn() the first lapsed day. graceLapseChanges() is what one run on a Manila day does; it
 * must agree with those dates on the day before, on, and after each boundary.
 */

type Case = { expires: string; days: number; lastGraceDay: string; lapses: string };

const CASES: Record<string, Case[]> = {
  "month ends": [
    { expires: "2026-01-31", days: 30, lastGraceDay: "2026-03-02", lapses: "2026-03-03" },
    { expires: "2026-01-31", days: 28, lastGraceDay: "2026-02-28", lapses: "2026-03-01" },
    { expires: "2026-01-31", days: 1, lastGraceDay: "2026-02-01", lapses: "2026-02-02" },
    { expires: "2026-03-31", days: 30, lastGraceDay: "2026-04-30", lapses: "2026-05-01" },
    { expires: "2026-04-30", days: 31, lastGraceDay: "2026-05-31", lapses: "2026-06-01" },
    { expires: "2026-06-30", days: 15, lastGraceDay: "2026-07-15", lapses: "2026-07-16" },
    { expires: "2026-08-31", days: 30, lastGraceDay: "2026-09-30", lapses: "2026-10-01" },
  ],
  "the year end": [
    { expires: "2026-12-31", days: 30, lastGraceDay: "2027-01-30", lapses: "2027-01-31" },
    { expires: "2026-12-31", days: 1, lastGraceDay: "2027-01-01", lapses: "2027-01-02" },
    { expires: "2026-12-15", days: 16, lastGraceDay: "2026-12-31", lapses: "2027-01-01" },
    { expires: "2026-12-02", days: 30, lastGraceDay: "2027-01-01", lapses: "2027-01-02" },
    { expires: "2026-12-31", days: 365, lastGraceDay: "2027-12-31", lapses: "2028-01-01" },
  ],
  "leap years": [
    { expires: "2028-02-28", days: 1, lastGraceDay: "2028-02-29", lapses: "2028-03-01" },
    { expires: "2028-02-29", days: 30, lastGraceDay: "2028-03-30", lapses: "2028-03-31" },
    { expires: "2028-01-31", days: 29, lastGraceDay: "2028-02-29", lapses: "2028-03-01" },
    { expires: "2028-01-30", days: 30, lastGraceDay: "2028-02-29", lapses: "2028-03-01" },
    { expires: "2027-01-30", days: 30, lastGraceDay: "2027-03-01", lapses: "2027-03-02" },
    { expires: "2027-02-28", days: 1, lastGraceDay: "2027-03-01", lapses: "2027-03-02" },
    { expires: "2028-02-29", days: 365, lastGraceDay: "2029-02-28", lapses: "2029-03-01" },
    { expires: "2100-02-28", days: 1, lastGraceDay: "2100-03-01", lapses: "2100-03-02" }, // 2100 is not a leap year
    { expires: "2000-02-28", days: 1, lastGraceDay: "2000-02-29", lapses: "2000-03-01" }, // 2000 is
  ],
  "0 grace days": [
    { expires: "2026-12-15", days: 0, lastGraceDay: "2026-12-15", lapses: "2026-12-16" },
    { expires: "2026-01-31", days: 0, lastGraceDay: "2026-01-31", lapses: "2026-02-01" },
    { expires: "2026-12-31", days: 0, lastGraceDay: "2026-12-31", lapses: "2027-01-01" },
    { expires: "2028-02-28", days: 0, lastGraceDay: "2028-02-28", lapses: "2028-02-29" },
    { expires: "2028-02-29", days: 0, lastGraceDay: "2028-02-29", lapses: "2028-03-01" },
    { expires: "2027-02-28", days: 0, lastGraceDay: "2027-02-28", lapses: "2027-03-01" },
  ],
};

function addOneDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function statusAfterRun(status: GraceCandidate["status"], expires: string, days: number, today: string) {
  const changes = graceLapseChanges({ id: "m1", status, expires_on: expires, levelPeriod: "year" }, days, today);
  return changes.at(-1)?.to ?? status;
}

describe.each(Object.entries(CASES))("grace and lapse dates: %s", (_group, cases) => {
  it.each(cases)("expiry $expires + $days grace days: last grace day $lastGraceDay, lapsed from $lapses", (c) => {
    expect(graceEndsOn(c.expires, c.days)).toBe(c.lastGraceDay);
    expect(lapsesOn(c.expires, c.days)).toBe(c.lapses);
    expect(addOneDay(c.lastGraceDay)).toBe(c.lapses);
  });

  it.each(cases)("a run on each boundary day ($expires, $days days) moves the member exactly then", (c) => {
    const dayAfterExpiry = addOneDay(c.expires);
    // On the expiry date the member is still active.
    expect(statusAfterRun("active", c.expires, c.days, c.expires)).toBe("active");
    // The day after expiry: grace, or straight through grace to lapsed with 0 grace days.
    expect(statusAfterRun("active", c.expires, c.days, dayAfterExpiry)).toBe(c.days === 0 ? "lapsed" : "grace");
    // Still grace on the last grace day (unless there is none), lapsed on the next day.
    if (c.days > 0) expect(statusAfterRun("grace", c.expires, c.days, c.lastGraceDay)).toBe("grace");
    expect(statusAfterRun("grace", c.expires, c.days, c.lapses)).toBe("lapsed");
    // A member found active long after the grace period goes through grace (never active -> lapsed).
    const changes = graceLapseChanges(
      { id: "m1", status: "active", expires_on: c.expires, levelPeriod: "month" },
      c.days,
      c.lapses,
    );
    expect(changes.map((x) => `${x.from}->${x.to}`)).toEqual(["active->grace", "grace->lapsed"]);
  });

  it.each(cases)("grace days left count down to 0 on the lapse day ($expires, $days days)", (c) => {
    expect(graceDaysLeft(c.lastGraceDay, c.expires, c.days)).toBe(1);
    expect(graceDaysLeft(c.lapses, c.expires, c.days)).toBe(0);
    expect(graceDaysLeft(addOneDay(c.expires), c.expires, c.days)).toBe(c.days);
  });
});

describe("0 grace days", () => {
  it("lapses the day after expiry in one run, with both history steps and the 0-day reason", () => {
    const changes = graceLapseChanges(
      { id: "m1", status: "active", expires_on: "2026-12-31", levelPeriod: "year" },
      0,
      "2027-01-01",
    );
    expect(changes).toEqual([
      { member_id: "m1", from: "active", to: "grace", reason: "Grace period started: renewal not paid by the expiry date, 31 Dec 2026" },
      { member_id: "m1", from: "grace", to: "lapsed", reason: "Grace period ended: renewal not paid by the expiry date, 31 Dec 2026 (no grace period)" },
    ]);
  });

  it("does nothing on the expiry date itself", () => {
    expect(
      graceLapseChanges({ id: "m1", status: "active", expires_on: "2028-02-29", levelPeriod: "month" }, 0, "2028-02-29"),
    ).toEqual([]);
  });

  it("treats a negative value as 0 (never a grace period that ends before the expiry date)", () => {
    expect(graceEndsOn("2026-12-31", -5)).toBe("2026-12-31");
    expect(lapsesOn("2026-12-31", -5)).toBe("2027-01-01");
  });

  it("accepts a timestamp-shaped expiry from the database (date part only)", () => {
    expect(graceEndsOn("2028-02-28T00:00:00+08:00", 1)).toBe("2028-02-29");
  });
});
