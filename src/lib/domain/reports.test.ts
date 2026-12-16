import { describe, expect, it } from "vitest";

import {
  AGEING_BUCKETS,
  ageingBucket,
  ageingRowsSchema,
  ageingTotals,
  alignMemberFlow,
  bucketOverdueInvoices,
  chartScale,
  daysOverdue,
  formatMonthLong,
  formatMonthShort,
  formatPercent,
  isMemberFlowEmpty,
  lastMonths,
  manilaNoon,
  memberFlowNotes,
  memberFlowRowsSchema,
  parseReportDate,
  retentionNote,
  retentionRate,
  retentionRowsSchema,
  retentionWindow,
} from "./reports";

/* MEM-10-2: the rules behind the dashboard reports. Same cases as supabase/tests/dashboard_reports.test.sql. */

describe("daysOverdue", () => {
  it.each([
    ["2031-06-15", "2031-06-15", 0],
    ["2031-06-16", "2031-06-15", -1],
    ["2031-06-14", "2031-06-15", 1],
    ["2031-05-16", "2031-06-15", 30],
    ["2031-05-15", "2031-06-15", 31],
    ["2031-04-16", "2031-06-15", 60],
    ["2031-04-15", "2031-06-15", 61],
    ["2028-02-28", "2028-03-01", 2], // leap year
    ["2030-12-31", "2031-01-01", 1], // year end
  ])("due %s, today %s -> %i days", (dueOn, today, days) => {
    expect(daysOverdue(dueOn, today)).toBe(days);
  });

  it("rejects malformed and impossible dates", () => {
    expect(() => daysOverdue("2031-02-30", "2031-03-01")).toThrow(RangeError);
    expect(() => daysOverdue("15/06/2031", "2031-06-15")).toThrow(RangeError);
  });
});

describe("ageingBucket", () => {
  it.each([
    [-5, null],
    [0, null],
    [1, "0-30"],
    [30, "0-30"],
    [31, "31-60"],
    [60, "31-60"],
    [61, "over-60"],
    [3650, "over-60"],
  ] as const)("%i days -> %s", (days, bucket) => {
    expect(ageingBucket(days)).toBe(bucket);
  });

  it("rejects non-integers", () => {
    expect(() => ageingBucket(1.5)).toThrow(RangeError);
    expect(() => ageingBucket(Number.NaN)).toThrow(RangeError);
  });
});

describe("bucketOverdueInvoices", () => {
  // The org A fixture of the SQL test, as_of 2031-06-15.
  const invoices = [
    { amount_centavos: 11111, due_on: "2031-06-15", status: "open" },
    { amount_centavos: 22222, due_on: "2031-06-16", status: "open" },
    { amount_centavos: 10000, due_on: "2031-06-14", status: "open" },
    { amount_centavos: 20050, due_on: "2031-05-16", status: "open" },
    { amount_centavos: 30000, due_on: "2031-05-15", status: "open" },
    { amount_centavos: 40000, due_on: "2031-04-16", status: "open" },
    { amount_centavos: 50000, due_on: "2031-04-15", status: "open" },
    { amount_centavos: 60025, due_on: "2026-01-01", status: "open" },
    { amount_centavos: 700000, due_on: "2031-05-01", status: "paid" },
    { amount_centavos: 800000, due_on: "2031-05-01", status: "void" },
    { amount_centavos: 900000, due_on: "2031-05-01", status: "waived" },
  ];

  it("matches the hand count of the SQL test", () => {
    expect(bucketOverdueInvoices(invoices, "2031-06-15")).toEqual([
      { bucket: "0-30", invoiceCount: 2, totalCentavos: 30050 },
      { bucket: "31-60", invoiceCount: 2, totalCentavos: 70000 },
      { bucket: "over-60", invoiceCount: 2, totalCentavos: 110025 },
    ]);
    expect(bucketOverdueInvoices(invoices, "2031-06-16")).toEqual([
      { bucket: "0-30", invoiceCount: 2, totalCentavos: 21111 },
      { bucket: "31-60", invoiceCount: 2, totalCentavos: 50050 },
      { bucket: "over-60", invoiceCount: 3, totalCentavos: 150025 },
    ]);
  });

  it("always returns the three buckets, zeros when nothing is overdue", () => {
    expect(bucketOverdueInvoices([], "2031-06-15").map((r) => [r.bucket, r.invoiceCount, r.totalCentavos])).toEqual([
      ["0-30", 0, 0],
      ["31-60", 0, 0],
      ["over-60", 0, 0],
    ]);
  });

  it("totals the buckets in integer centavos", () => {
    expect(ageingTotals(bucketOverdueInvoices(invoices, "2031-06-15"))).toEqual({
      invoiceCount: 6,
      totalCentavos: 210075,
    });
  });
});

describe("retentionRate and formatPercent", () => {
  it("renewed / due", () => {
    expect(retentionRate(4, 9)).toBeCloseTo(4 / 9);
    expect(retentionRate(0, 6)).toBe(0);
    expect(retentionRate(3, 3)).toBe(1);
  });

  it("is null when nobody was due (no division by zero)", () => {
    expect(retentionRate(0, 0)).toBeNull();
  });

  it("rejects impossible counts", () => {
    expect(() => retentionRate(5, 4)).toThrow(RangeError);
    expect(() => retentionRate(-1, 4)).toThrow(RangeError);
    expect(() => retentionRate(1.5, 4)).toThrow(RangeError);
  });

  it.each([
    [4 / 9, "44.4%"],
    [3 / 10, "30%"],
    [2 / 3, "66.7%"],
    [1, "100%"],
    [0, "0%"],
    [0.9996, "99.9%"], // MEM-10-3 fix: 2,499 of 2,500 is not "100%"
    [0.0004, "0.1%"], // MEM-10-3 fix: 1 of 2,500 is not "0%"
    [1 / 1000, "0.1%"],
  ])("%f -> %s", (rate, text) => {
    expect(formatPercent(rate)).toBe(text);
  });

  it("rejects rates outside 0..1", () => {
    expect(() => formatPercent(1.2)).toThrow(RangeError);
    expect(() => formatPercent(Number.NaN)).toThrow(RangeError);
  });
});

describe("retentionWindow", () => {
  it("is the 12 months before today, today excluded (same as the SQL)", () => {
    expect(retentionWindow("2031-06-15")).toEqual({ from: "2030-06-15", to: "2031-06-14" });
    expect(retentionWindow("2031-01-01")).toEqual({ from: "2030-01-01", to: "2030-12-31" });
  });

  it("clamps 29 February like Postgres", () => {
    expect(retentionWindow("2028-02-29")).toEqual({ from: "2027-02-28", to: "2028-02-28" });
  });
});

describe("lastMonths (Manila)", () => {
  it("gives the 12 months ending with the current Manila month, oldest first", () => {
    const months = lastMonths(new Date("2031-06-15T04:00:00Z"));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2030-07-01");
    expect(months[11]).toBe("2031-06-01");
  });

  it("uses the Manila month, not UTC, at midnight", () => {
    // 31 Dec 2030 16:00 UTC is already 1 Jan 2031 in Manila.
    const months = lastMonths(new Date("2030-12-31T16:00:00Z"));
    expect(months[11]).toBe("2031-01-01");
    expect(months[0]).toBe("2030-02-01");
    expect(lastMonths(new Date("2030-12-31T15:59:59Z"))[11]).toBe("2030-12-01");
  });

  it("rejects a bad count", () => {
    expect(() => lastMonths(new Date(), 0)).toThrow(RangeError);
  });
});

describe("month labels", () => {
  it("formats short and long month names", () => {
    expect(formatMonthShort("2031-06-01")).toBe("Jun");
    expect(formatMonthLong("2031-06-01")).toBe("June 2031");
    expect(formatMonthLong("2030-12-01")).toBe("December 2030");
  });
});

describe("chartScale", () => {
  it.each([
    [0, 1, [0, 1]],
    [1, 1, [0, 1]],
    [3, 3, [0, 1, 2, 3]],
    [7, 8, [0, 2, 4, 6, 8]],
    [23, 30, [0, 10, 20, 30]],
    [140, 150, [0, 50, 100, 150]],
  ])("max %i -> top %i", (max, top, ticks) => {
    expect(chartScale(max)).toEqual({ top, ticks });
  });

  it("always covers the max", () => {
    for (let max = 0; max < 500; max += 7) expect(chartScale(max).top).toBeGreaterThanOrEqual(max);
  });
});

describe("member flow", () => {
  const now = new Date("2031-06-15T04:00:00Z");

  it("fills months the database did not return with zeros", () => {
    const rows = alignMemberFlow([{ month: "2031-01-01", newMembers: 1, lapsedMembers: 0 }], now);
    expect(rows).toHaveLength(12);
    expect(rows.find((r) => r.month === "2031-01-01")).toEqual({
      month: "2031-01-01",
      newMembers: 1,
      lapsedMembers: 0,
    });
    expect(rows.filter((r) => r.newMembers + r.lapsedMembers > 0)).toHaveLength(1);
  });

  it("is empty only when every month is zero", () => {
    expect(isMemberFlowEmpty(alignMemberFlow([], now))).toBe(true);
    expect(isMemberFlowEmpty([{ month: "2031-06-01", newMembers: 0, lapsedMembers: 1 }])).toBe(false);
  });
});

describe("result schemas", () => {
  it("parses member flow rows (bigint as string too)", () => {
    expect(memberFlowRowsSchema.parse([{ month: "2031-06-01", new_members: "2", lapsed_members: 0 }])).toEqual([
      { month: "2031-06-01", newMembers: 2, lapsedMembers: 0 },
    ]);
    expect(memberFlowRowsSchema.safeParse([{ month: "June", new_members: 1, lapsed_members: 0 }]).success).toBe(false);
    expect(memberFlowRowsSchema.safeParse([{ month: "2031-06-01", new_members: -1, lapsed_members: 0 }]).success).toBe(
      false,
    );
  });

  it("parses the single retention row and refuses renewed > due", () => {
    const row = { window_start: "2030-06-15", window_end: "2031-06-14", due_members: 9, renewed_members: 4 };
    expect(retentionRowsSchema.parse([row])).toEqual({ from: "2030-06-15", to: "2031-06-14", due: 9, renewed: 4 });
    expect(retentionRowsSchema.safeParse([]).success).toBe(false);
    expect(retentionRowsSchema.safeParse([{ ...row, renewed_members: 10 }]).success).toBe(false);
  });

  it("needs the three ageing buckets in order", () => {
    const rows = AGEING_BUCKETS.map((bucket) => ({ bucket, invoice_count: 1, total_centavos: "10000" }));
    expect(ageingRowsSchema.parse(rows)[2]).toEqual({ bucket: "over-60", invoiceCount: 1, totalCentavos: 10000 });
    expect(ageingRowsSchema.safeParse(rows.slice(0, 2)).success).toBe(false);
    expect(ageingRowsSchema.safeParse([...rows].reverse()).success).toBe(false);
    expect(ageingRowsSchema.safeParse([{ ...rows[0], total_centavos: 1.5 }, rows[1], rows[2]]).success).toBe(false);
  });
});

/* MEM-10-3 (Test): edge cases of the rules above and the report date filter. */

describe("dues ageing at the bucket edges, from real dates", () => {
  // Due dates counted back from 2031-03-02 across February (28 days in 2031) and from 1 January.
  it.each([
    ["2031-01-31", "2031-03-02", 30, "0-30"],
    ["2031-01-30", "2031-03-02", 31, "31-60"],
    ["2031-01-01", "2031-03-02", 60, "31-60"],
    ["2030-12-31", "2031-03-02", 61, "over-60"],
    ["2030-12-02", "2031-01-01", 30, "0-30"],
    ["2030-12-01", "2031-01-01", 31, "31-60"],
    ["2030-11-02", "2031-01-01", 60, "31-60"],
    ["2030-11-01", "2031-01-01", 61, "over-60"],
    ["2028-01-30", "2028-02-29", 30, "0-30"], // leap day
    ["2028-01-29", "2028-02-29", 31, "31-60"],
  ] as const)("due %s, as of %s: %i days -> %s", (dueOn, today, days, bucket) => {
    expect(daysOverdue(dueOn, today)).toBe(days);
    expect(ageingBucket(daysOverdue(dueOn, today))).toBe(bucket);
  });

  it("puts one ₱ invoice at each of 30, 31, 60 and 61 days in the right bucket", () => {
    const today = "2031-06-15";
    const rows = bucketOverdueInvoices(
      [
        { status: "open", due_on: "2031-05-16", amount_centavos: 3000 }, // 30 days
        { status: "open", due_on: "2031-05-15", amount_centavos: 3100 }, // 31 days
        { status: "open", due_on: "2031-04-16", amount_centavos: 6000 }, // 60 days
        { status: "open", due_on: "2031-04-15", amount_centavos: 6100 }, // 61 days
      ],
      today,
    );
    expect(rows).toEqual([
      { bucket: "0-30", invoiceCount: 1, totalCentavos: 3000 },
      { bucket: "31-60", invoiceCount: 2, totalCentavos: 9100 },
      { bucket: "over-60", invoiceCount: 1, totalCentavos: 6100 },
    ]);
  });
});

describe("retention, more cases", () => {
  it("a small org: 0 of 6 is 0%, 1 of 6 is 16.7%, 6 of 6 is 100%", () => {
    expect(formatPercent(retentionRate(0, 6)!)).toBe("0%");
    expect(formatPercent(retentionRate(1, 6)!)).toBe("16.7%");
    expect(formatPercent(retentionRate(6, 6)!)).toBe("100%");
  });

  it("never rounds a partial rate to 0% or 100%", () => {
    expect(formatPercent(retentionRate(2499, 2500)!)).toBe("99.9%");
    expect(formatPercent(retentionRate(1, 2500)!)).toBe("0.1%");
    expect(formatPercent(retentionRate(1999, 2000)!)).toBe("99.9%");
  });

  it("the window moves with the report date", () => {
    expect(retentionWindow("2026-11-30")).toEqual({ from: "2025-11-30", to: "2026-11-29" });
    expect(retentionWindow("2027-03-01")).toEqual({ from: "2026-03-01", to: "2027-02-28" });
  });

  it("the result schema refuses negative or fractional counts from the database", () => {
    const row = { window_start: "2030-06-15", window_end: "2031-06-14", due_members: 9, renewed_members: 4 };
    expect(retentionRowsSchema.safeParse([{ ...row, due_members: -1 }]).success).toBe(false);
    expect(retentionRowsSchema.safeParse([{ ...row, renewed_members: 1.5 }]).success).toBe(false);
    expect(retentionRowsSchema.safeParse([]).success).toBe(false);
    expect(retentionRowsSchema.safeParse([row, row]).success).toBe(false);
  });
});

describe("parseReportDate (?asOf=)", () => {
  const today = "2026-12-16";

  it("no value or an empty one means today, no error", () => {
    expect(parseReportDate(undefined, today)).toEqual({ asOf: null, value: "", error: null });
    expect(parseReportDate("  ", today)).toEqual({ asOf: null, value: "", error: null });
  });

  it("accepts a past calendar date", () => {
    expect(parseReportDate("2026-11-30", today)).toEqual({ asOf: "2026-11-30", value: "2026-11-30", error: null });
    expect(parseReportDate("2000-01-01", today).asOf).toBe("2000-01-01");
    expect(parseReportDate("2024-02-29", today).asOf).toBe("2024-02-29");
  });

  it("today is the default (null), not an explicit date", () => {
    expect(parseReportDate(today, today)).toEqual({ asOf: null, value: today, error: null });
  });

  it.each([
    "2026-02-30",
    "2025-02-29",
    "2026-13-01",
    "16/12/2026",
    "2026-12-1",
    "yesterday",
    "2026-12-01T00:00:00Z",
    "'; drop table membership.members; --",
  ])("refuses %j with a plain message and falls back to today", (raw) => {
    const result = parseReportDate(raw, today);
    expect(result.asOf).toBeNull();
    expect(result.error).toBe("Enter the report date as a real calendar date (YYYY-MM-DD). Showing today's figures instead.");
  });

  it("refuses a future date and one before 2000", () => {
    expect(parseReportDate("2026-12-17", today)).toMatchObject({ asOf: null, error: expect.stringMatching(/after today/) });
    expect(parseReportDate("1999-12-31", today)).toMatchObject({ asOf: null, error: expect.stringMatching(/before 1 January 2000/) });
  });

  it("refuses a repeated parameter (?asOf=a&asOf=b)", () => {
    expect(parseReportDate(["2026-11-30", "2026-10-01"], today)).toMatchObject({ asOf: null, error: expect.any(String) });
  });

  it("keeps at most 32 characters of what was typed", () => {
    expect(parseReportDate("x".repeat(5000), today).value).toHaveLength(32);
  });
});

describe("manilaNoon", () => {
  it("is 04:00 UTC on that day, so Manila and UTC agree on the date", () => {
    expect(manilaNoon("2026-12-01").toISOString()).toBe("2026-12-01T04:00:00.000Z");
    expect(lastMonths(manilaNoon("2026-01-01")).at(-1)).toBe("2026-01-01");
    expect(lastMonths(manilaNoon("2026-01-01"))[0]).toBe("2025-02-01");
  });

  it("rejects an invalid date", () => {
    expect(() => manilaNoon("2026-02-30")).toThrow(RangeError);
  });
});

/* MEM-10-4 (Polish): plain notes for thin data. */

describe("retentionNote", () => {
  it("explains 0 of 6 (the seed demo): nobody renewed yet, and each renewal moves the rate a lot", () => {
    expect(retentionNote(0, 6)).toBe(
      "None of the 6 members whose membership ended has paid for the next period yet (members still in the grace period count as not renewed). Only 6 members were due to renew, so each renewal moves the rate by about 16.7 percentage points.",
    );
  });

  it("one member due", () => {
    expect(retentionNote(1, 1)).toBe("Only 1 member was due to renew, so the rate is either 0% or 100%.");
    expect(retentionNote(0, 1)).toMatch(/^The member whose membership ended has not paid/);
  });

  it("small but some renewed: only the small-numbers sentence", () => {
    expect(retentionNote(4, 9)).toBe("Only 9 members were due to renew, so each renewal moves the rate by about 11.1 percentage points.");
  });

  it("no note when enough members were due and some renewed, or when nobody was due", () => {
    expect(retentionNote(15, 20)).toBeNull();
    expect(retentionNote(0, 0)).toBeNull();
  });

  it("still flags 0 renewed on a big org", () => {
    expect(retentionNote(0, 120)).toMatch(/^None of the 120 members/);
  });

  it("rejects impossible counts", () => {
    expect(() => retentionNote(3, 2)).toThrow(RangeError);
  });
});

describe("memberFlowNotes", () => {
  const months = lastMonths(new Date("2026-12-16T04:00:00Z"));
  const flow = (values: Record<string, [number, number]>) =>
    months.map((month) => ({ month, newMembers: values[month]?.[0] ?? 0, lapsedMembers: values[month]?.[1] ?? 0 }));

  it("explains the seed demo: only lapses in one month", () => {
    expect(memberFlowNotes(flow({ "2026-11-01": [0, 3] }))).toEqual([
      "No one joined in these 12 months. A member counts as new in the month their first payment is confirmed.",
      "11 of the 12 months had no new or lapsed members, so they have no bars.",
    ]);
  });

  it("only new members", () => {
    expect(memberFlowNotes(flow({ "2026-12-01": [1, 0] }))[0]).toMatch(/^No one lapsed/);
  });

  it("no notes when every month has something, or when the chart is empty", () => {
    expect(memberFlowNotes(months.map((month) => ({ month, newMembers: 1, lapsedMembers: 1 })))).toEqual([]);
    expect(memberFlowNotes(flow({}))).toEqual([]);
  });

  it("one empty month", () => {
    const rows = months.map((month, i) => ({ month, newMembers: i === 0 ? 0 : 2, lapsedMembers: i === 0 ? 0 : 1 }));
    expect(memberFlowNotes(rows)).toEqual(["1 month had no new or lapsed members, so it has no bars."]);
  });
});
