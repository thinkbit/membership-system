import { describe, expect, it } from "vitest";

import {
  describeFirstYearDues,
  firstYearDues,
  formatLongDate,
  monthsLeftInCalendarYear,
  prorateCentavos,
} from "./first-year-dues";

/*
 * MEM-03-5: pro-rated first-year dues. Join dates 1 January, 1 July, 31 December and 29 February
 * for both membership-year settings, plus monthly and lifetime levels and the rounding rule.
 * The same cases are checked against the SQL function in supabase/tests/prorated_first_year_dues.test.sql.
 */

const YEARLY_1200 = 120_000; // ₱1,200.00

describe("monthsLeftInCalendarYear", () => {
  it("counts the join month as a whole month", () => {
    expect(monthsLeftInCalendarYear("2026-01-01")).toBe(12);
    expect(monthsLeftInCalendarYear("2026-01-31")).toBe(12);
    expect(monthsLeftInCalendarYear("2028-02-29")).toBe(11);
    expect(monthsLeftInCalendarYear("2026-07-01")).toBe(6);
    expect(monthsLeftInCalendarYear("2026-07-31")).toBe(6);
    expect(monthsLeftInCalendarYear("2026-12-31")).toBe(1);
  });

  it("rejects dates that do not exist", () => {
    expect(() => monthsLeftInCalendarYear("2026-02-29")).toThrow(RangeError);
    expect(() => monthsLeftInCalendarYear("not a date")).toThrow(RangeError);
  });
});

describe("prorateCentavos", () => {
  it("returns whole centavos, rounding halves up", () => {
    // 100 x 6 / 12 = 50 exactly.
    expect(prorateCentavos(100, 6)).toBe(50);
    // 1 x 6 / 12 = 0.5 -> 1 (half up).
    expect(prorateCentavos(1, 6)).toBe(1);
    // 1 x 5 / 12 = 0.416... -> 0.
    expect(prorateCentavos(1, 5)).toBe(0);
    // 100_001 x 11 / 12 = 91_667.58... -> 91_668.
    expect(prorateCentavos(100_001, 11)).toBe(91_668);
    // 99_999 x 1 / 12 = 8_333.25 -> 8_333.
    expect(prorateCentavos(99_999, 1)).toBe(8_333);
    // 18 x 1 / 12 = 1.5 -> 2 (half up, never banker's rounding).
    expect(prorateCentavos(18, 1)).toBe(2);
    expect(prorateCentavos(30, 1)).toBe(3); // 2.5 -> 3
  });

  it("matches Math.round on every month for a spread of amounts, and is always an integer", () => {
    for (const dues of [0, 1, 7, 99, 100, 12_345, 120_000, 150_050, 999_999, 1_000_000_000]) {
      for (let months = 0; months <= 12; months++) {
        const result = prorateCentavos(dues, months);
        expect(Number.isInteger(result)).toBe(true);
        expect(result).toBe(Math.round((dues * months) / 12));
      }
    }
  });

  it("charges the full dues for 12 months and nothing for 0", () => {
    expect(prorateCentavos(150_050, 12)).toBe(150_050);
    expect(prorateCentavos(150_050, 0)).toBe(0);
  });

  it("rejects fractional or negative centavos and months outside 0..12", () => {
    expect(() => prorateCentavos(10.5, 6)).toThrow(RangeError);
    expect(() => prorateCentavos(-100, 6)).toThrow(RangeError);
    expect(() => prorateCentavos(100, 13)).toThrow(RangeError);
    expect(() => prorateCentavos(100, 1.5)).toThrow(RangeError);
  });
});

describe("firstYearDues: calendar-year org, yearly level", () => {
  const calendar = (joinDate: string, duesCentavos = YEARLY_1200) =>
    firstYearDues({ duesCentavos, period: "year", membershipYear: "calendar", joinDate });

  it("joining in July on a ₱1,200.00 level costs ₱600.00 (6 of 12 months)", () => {
    expect(calendar("2026-07-01")).toEqual({
      amountCentavos: 60_000,
      fullDuesCentavos: YEARLY_1200,
      periodStart: "2026-07-01",
      periodEnd: "2026-12-31",
      monthsBilled: 6,
      prorated: true,
    });
    expect(calendar("2026-07-31").amountCentavos).toBe(60_000);
  });

  it("joining on 1 January pays the full year", () => {
    expect(calendar("2026-01-01")).toEqual({
      amountCentavos: YEARLY_1200,
      fullDuesCentavos: YEARLY_1200,
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      monthsBilled: 12,
      prorated: false,
    });
  });

  it("joining on 31 December pays one month", () => {
    expect(calendar("2026-12-31")).toEqual({
      amountCentavos: 10_000,
      fullDuesCentavos: YEARLY_1200,
      periodStart: "2026-12-31",
      periodEnd: "2026-12-31",
      monthsBilled: 1,
      prorated: true,
    });
  });

  it("joining on 29 February (leap year) pays 11 of 12 months", () => {
    expect(calendar("2028-02-29")).toEqual({
      amountCentavos: 110_000,
      fullDuesCentavos: YEARLY_1200,
      periodStart: "2028-02-29",
      periodEnd: "2028-12-31",
      monthsBilled: 11,
      prorated: true,
    });
  });

  it("rounds amounts that do not divide evenly to whole centavos", () => {
    // ₱1,500.50 x 11/12 = ₱1,375.4583... -> ₱1,375.46.
    expect(calendar("2028-02-29", 150_050).amountCentavos).toBe(137_546);
    // ₱999.99 x 1/12 = ₱83.3325 -> ₱83.33.
    expect(calendar("2026-12-31", 99_999).amountCentavos).toBe(8_333);
  });

  it("a free level stays free", () => {
    expect(calendar("2026-07-01", 0)).toMatchObject({ amountCentavos: 0, prorated: false });
  });
});

describe("firstYearDues: anniversary-year org, yearly level", () => {
  const anniversary = (joinDate: string) =>
    firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "anniversary", joinDate });

  it.each([
    ["2026-01-01", "2026-12-31"],
    ["2026-07-01", "2027-06-30"],
    ["2026-12-31", "2027-12-30"],
    // 29 Feb + 1 year clamps to 28 Feb (like Postgres and renewals), so the year ends on 27 Feb.
    ["2028-02-29", "2029-02-27"],
  ])("joining on %s covers one full year to %s at the full dues", (joinDate, periodEnd) => {
    expect(anniversary(joinDate)).toEqual({
      amountCentavos: YEARLY_1200,
      fullDuesCentavos: YEARLY_1200,
      periodStart: joinDate,
      periodEnd,
      monthsBilled: 12,
      prorated: false,
    });
  });
});

describe("firstYearDues: monthly and lifetime levels are never pro-rated", () => {
  const JOIN_DATES = ["2026-01-01", "2026-07-01", "2026-12-31", "2028-02-29"];

  for (const membershipYear of ["calendar", "anniversary"] as const) {
    it.each(JOIN_DATES)(`monthly level, ${membershipYear} year, joining %s: full dues for one month`, (joinDate) => {
      const result = firstYearDues({ duesCentavos: 10_000, period: "month", membershipYear, joinDate });
      expect(result.amountCentavos).toBe(10_000);
      expect(result.prorated).toBe(false);
      expect(result.monthsBilled).toBeNull();
      expect(result.periodStart).toBe(joinDate);
    });

    it.each(JOIN_DATES)(`lifetime level, ${membershipYear} year, joining %s: full dues, no end date`, (joinDate) => {
      const result = firstYearDues({ duesCentavos: 500_000, period: "lifetime", membershipYear, joinDate });
      expect(result).toEqual({
        amountCentavos: 500_000,
        fullDuesCentavos: 500_000,
        periodStart: joinDate,
        periodEnd: null,
        monthsBilled: null,
        prorated: false,
      });
    });
  }

  it("monthly periods end the day before the same date next month", () => {
    const at = (joinDate: string) =>
      firstYearDues({ duesCentavos: 10_000, period: "month", membershipYear: "calendar", joinDate }).periodEnd;
    expect(at("2026-01-01")).toBe("2026-01-31");
    expect(at("2026-12-31")).toBe("2027-01-30");
    expect(at("2028-02-29")).toBe("2028-03-28");
  });
});

describe("firstYearDues: input checks", () => {
  it("rejects bad dates and amounts", () => {
    expect(() => firstYearDues({ duesCentavos: 100, period: "year", membershipYear: "calendar", joinDate: "2026-13-01" })).toThrow(
      RangeError,
    );
    expect(() => firstYearDues({ duesCentavos: 1.5, period: "year", membershipYear: "calendar", joinDate: "2026-07-01" })).toThrow(
      RangeError,
    );
  });

  it("accepts a timestamp and uses its date part", () => {
    expect(
      firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "calendar", joinDate: "2026-07-15T08:00:00+08:00" })
        .periodStart,
    ).toBe("2026-07-15");
  });
});

describe("describeFirstYearDues", () => {
  it("explains a pro-rated amount in plain words", () => {
    const dues = firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "calendar", joinDate: "2026-07-01" });
    expect(describeFirstYearDues(dues)).toBe("₱600.00 for 6 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00)");
  });

  it("says 1 of 12 months for a December join", () => {
    const dues = firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "calendar", joinDate: "2026-12-31" });
    expect(describeFirstYearDues(dues)).toBe("₱100.00 for 1 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00)");
  });

  it("returns null when nothing is pro-rated", () => {
    expect(
      describeFirstYearDues(firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "calendar", joinDate: "2026-01-01" })),
    ).toBeNull();
    expect(
      describeFirstYearDues(
        firstYearDues({ duesCentavos: YEARLY_1200, period: "year", membershipYear: "anniversary", joinDate: "2026-07-01" }),
      ),
    ).toBeNull();
  });

  it("formats calendar days without a time zone shift", () => {
    expect(formatLongDate("2028-02-29")).toBe("29 February 2028");
    expect(formatLongDate("2026-12-31")).toBe("31 December 2026");
  });
});
