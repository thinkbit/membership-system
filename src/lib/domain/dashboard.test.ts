import { describe, expect, it } from "vitest";

import {
  addDays,
  buildStatusCounts,
  canViewDashboard,
  centavosResultSchema,
  isInPeriod,
  isRenewalDue,
  manilaMonthPeriod,
  manilaToday,
  manilaYearPeriod,
  renewalWindow,
  sumConfirmedDues,
} from "./dashboard";
import { formatPhp } from "./money";

const at = (iso: string) => new Date(iso);

describe("who can open the dashboard", () => {
  it.each(["owner", "admin", "treasurer", "platform_admin"])("%s can", (access) => {
    expect(canViewDashboard(access)).toBe(true);
  });

  it.each(["member", "", null, undefined, "OWNER"])("%s cannot", (access) => {
    expect(canViewDashboard(access)).toBe(false);
  });
});

describe("manilaToday (UTC+8)", () => {
  it.each([
    ["2026-12-09T03:00:00Z", "2026-12-09"],
    ["2026-12-09T15:59:59Z", "2026-12-09"], // 23:59:59 Manila
    ["2026-12-09T16:00:00Z", "2026-12-10"], // midnight Manila, still the 9th in UTC
    ["2026-11-30T16:00:00Z", "2026-12-01"], // month end
    ["2026-12-31T15:59:59Z", "2026-12-31"], // last second of the year in Manila
    ["2026-12-31T16:00:00Z", "2027-01-01"], // new year in Manila, still 2026 in UTC
    ["2028-02-28T16:00:00Z", "2028-02-29"], // leap day
  ])("%s is %s in Manila", (instant, expected) => {
    expect(manilaToday(at(instant))).toBe(expected);
  });

  it("rejects an invalid date", () => {
    expect(() => manilaToday(new Date("nope"))).toThrow(RangeError);
  });
});

describe("addDays", () => {
  it.each([
    ["2026-12-09", 29, "2027-01-07"],
    ["2026-01-31", 1, "2026-02-01"],
    ["2026-02-28", 1, "2026-03-01"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2026-12-31", 1, "2027-01-01"],
    ["2027-01-01", -1, "2026-12-31"],
  ])("%s + %i = %s", (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });

  it("rejects malformed input", () => {
    expect(() => addDays("2026-13-01", 1)).toThrow(RangeError);
    expect(() => addDays("2026-12-09", 1.5)).toThrow(RangeError);
  });
});

describe("renewals due in the next 30 days", () => {
  it("covers today through today + 29 (Manila)", () => {
    expect(renewalWindow(at("2026-12-09T02:00:00Z"))).toEqual({ from: "2026-12-09", to: "2027-01-07" });
  });

  it("uses the Manila date late in the UTC evening", () => {
    // 2026-12-09 17:00 UTC is already 10 Dec in Manila.
    expect(renewalWindow(at("2026-12-09T17:00:00Z"))).toEqual({ from: "2026-12-10", to: "2027-01-08" });
  });

  it("crosses month and year ends", () => {
    expect(renewalWindow(at("2026-12-20T00:00:00Z"))).toEqual({ from: "2026-12-20", to: "2027-01-18" });
    expect(renewalWindow(at("2027-02-15T00:00:00Z"))).toEqual({ from: "2027-02-15", to: "2027-03-16" });
  });

  const today = "2026-12-09";
  it.each([
    ["active, expires today", { status: "active", expires_on: "2026-12-09" }, true],
    ["active, expires on day 30", { status: "active", expires_on: "2027-01-07" }, true],
    ["active, expires on day 31", { status: "active", expires_on: "2027-01-08" }, false],
    ["active, expired yesterday", { status: "active", expires_on: "2026-12-08" }, false],
    ["active, no expiry (lifetime)", { status: "active", expires_on: null }, false],
    ["grace, expires soon", { status: "grace", expires_on: "2026-12-10" }, false],
    ["suspended, expires soon", { status: "suspended", expires_on: "2026-12-10" }, false],
  ] as const)("%s -> %s", (_label, member, expected) => {
    expect(isRenewalDue(member, today)).toBe(expected);
  });
});

describe("Manila month and year periods", () => {
  it("this month starts and ends at Manila midnight", () => {
    expect(manilaMonthPeriod(at("2026-12-09T05:00:00Z"))).toEqual({
      start: "2026-11-30T16:00:00.000Z",
      end: "2026-12-31T16:00:00.000Z",
    });
  });

  it("the last evening of the month in Manila is still that month", () => {
    // 30 Nov 23:30 Manila
    expect(manilaMonthPeriod(at("2026-11-30T15:30:00Z")).start).toBe("2026-10-31T16:00:00.000Z");
  });

  it("midnight on the 1st in Manila is already the new month (while UTC is still on the 30th)", () => {
    expect(manilaMonthPeriod(at("2026-11-30T16:00:00Z")).start).toBe("2026-11-30T16:00:00.000Z");
  });

  it("rolls December into January of the next year", () => {
    expect(manilaMonthPeriod(at("2026-12-31T15:59:59Z"))).toEqual({
      start: "2026-11-30T16:00:00.000Z",
      end: "2026-12-31T16:00:00.000Z",
    });
    expect(manilaMonthPeriod(at("2026-12-31T16:00:00Z"))).toEqual({
      start: "2026-12-31T16:00:00.000Z",
      end: "2027-01-31T16:00:00.000Z",
    });
  });

  it("handles February in a leap year", () => {
    expect(manilaMonthPeriod(at("2028-02-10T00:00:00Z"))).toEqual({
      start: "2028-01-31T16:00:00.000Z",
      end: "2028-02-29T16:00:00.000Z",
    });
  });

  it("this year runs from 1 Jan to 1 Jan, Manila midnight", () => {
    expect(manilaYearPeriod(at("2026-06-15T00:00:00Z"))).toEqual({
      start: "2025-12-31T16:00:00.000Z",
      end: "2026-12-31T16:00:00.000Z",
    });
    // New Year's Day 00:00 Manila is still 31 Dec in UTC, but already counts as next year.
    expect(manilaYearPeriod(at("2026-12-31T16:00:00Z")).start).toBe("2026-12-31T16:00:00.000Z");
  });

  it("periods are half-open: the end instant belongs to the next period", () => {
    const dec = manilaMonthPeriod(at("2026-12-09T00:00:00Z"));
    expect(isInPeriod("2026-11-30T16:00:00Z", dec)).toBe(true);
    expect(isInPeriod("2026-12-31T15:59:59.999Z", dec)).toBe(true);
    expect(isInPeriod("2026-12-31T16:00:00Z", dec)).toBe(false);
    expect(isInPeriod("2026-11-30T15:59:59.999Z", dec)).toBe(false);
    expect(isInPeriod("garbage", dec)).toBe(false);
  });
});

describe("dues collected", () => {
  const now = at("2026-12-09T05:00:00Z");
  const month = manilaMonthPeriod(now);
  const year = manilaYearPeriod(now);
  const payments = [
    { amount_centavos: 50000, status: "confirmed", confirmed_at: "2026-12-01T00:00:00+08:00" }, // first moment of Dec
    { amount_centavos: 150050, status: "confirmed", confirmed_at: "2026-12-31T23:59:59+08:00" }, // last second of Dec
    { amount_centavos: 20000, status: "confirmed", confirmed_at: "2026-11-30T23:59:59+08:00" }, // last second of Nov
    { amount_centavos: 30000, status: "confirmed", confirmed_at: "2026-01-01T00:00:00+08:00" }, // first moment of 2026
    { amount_centavos: 99900, status: "confirmed", confirmed_at: "2025-12-31T23:59:59+08:00" }, // last second of 2025
    { amount_centavos: 77700, status: "confirmed", confirmed_at: "2027-01-01T00:00:00+08:00" }, // first moment of 2027
    { amount_centavos: 11100, status: "pending", confirmed_at: null },
    { amount_centavos: 22200, status: "rejected", confirmed_at: "2026-12-05T10:00:00+08:00" },
  ];

  it("this month adds confirmed payments from 1 Dec 00:00 to 31 Dec 23:59:59 Manila", () => {
    const total = sumConfirmedDues(payments, month);
    expect(total).toBe(50000 + 150050);
    expect(formatPhp(total)).toBe("₱2,000.50");
  });

  it("this year adds confirmed payments from 1 Jan 00:00 to 31 Dec 23:59:59 Manila", () => {
    const total = sumConfirmedDues(payments, year);
    expect(total).toBe(50000 + 150050 + 20000 + 30000);
    expect(formatPhp(total)).toBe("₱2,500.50");
  });

  it("ignores pending and rejected payments", () => {
    const onlyUnconfirmed = payments.filter((p) => p.status !== "confirmed");
    expect(sumConfirmedDues(onlyUnconfirmed, year)).toBe(0);
    expect(formatPhp(0)).toBe("₱0.00");
  });

  it("validates the amount returned by the database", () => {
    expect(centavosResultSchema.parse(250050)).toBe(250050);
    expect(centavosResultSchema.parse("250050")).toBe(250050);
    expect(centavosResultSchema.safeParse(-1).success).toBe(false);
    expect(centavosResultSchema.safeParse(10.5).success).toBe(false);
    expect(centavosResultSchema.safeParse("abc").success).toBe(false);
  });
});

describe("members by status", () => {
  it("lists every status in lifecycle order and totals them", () => {
    const { byStatus, total } = buildStatusCounts({ active: 20, grace: 3, lapsed: 2, applied: 1 });
    expect(byStatus.map((s) => s.status)).toEqual([
      "applied",
      "pending_payment",
      "active",
      "grace",
      "lapsed",
      "suspended",
      "rejected",
      "archived",
    ]);
    expect(byStatus.find((s) => s.status === "active")?.count).toBe(20);
    expect(byStatus.find((s) => s.status === "archived")?.count).toBe(0);
    expect(total).toBe(26);
  });

  it("treats missing or invalid counts as 0", () => {
    expect(buildStatusCounts({ active: null, grace: undefined, lapsed: -3, suspended: Number.NaN }).total).toBe(0);
  });
});
