import { z } from "zod";

import type { IsoDate } from "./dashboard";
import { formatPhp } from "./money";
import type { MembershipYear } from "./organization-settings";
import { renewalPeriodEnd, type LevelPeriod } from "./renewals";

/**
 * Pro-rated first-year dues (MEM-03-5). The first invoice a new member gets (when an application
 * is approved) is worked out here and, with the same rules, by membership.first_year_dues_centavos()
 * in supabase/migrations/20261214051528_prorated_first_year_dues.sql. Keep both in sync.
 *
 * - Calendar-year org, yearly level: the membership runs to 31 December, so the member pays only
 *   for the months left in the year, counting the join month as a whole month:
 *   dues x (13 - join month) / 12. Joining in July -> 6 of 12 months; in January -> the full dues.
 * - Anniversary-year org, yearly level: the first invoice covers one full year from the join date
 *   (join date + 1 year - 1 day) at the full yearly dues. Never pro-rated.
 * - Monthly and lifetime levels: never pro-rated.
 *
 * Rounding: always to the nearest whole centavo, halves rounded up (amounts are never negative):
 * floor((dues x months + 6) / 12) in integer maths, so the result is the same every time, in
 * TypeScript and in SQL.
 */

export const MONTHS_PER_YEAR = 12;

export type FirstYearDuesInput = {
  /** The level's full dues, integer centavos. */
  duesCentavos: number;
  period: LevelPeriod;
  membershipYear: MembershipYear;
  /** The day the membership starts (the approval day, Manila), "YYYY-MM-DD". */
  joinDate: IsoDate;
};

export type FirstYearDues = {
  /** What the first invoice asks for, integer centavos. */
  amountCentavos: number;
  /** The level's full dues, for "₱600.00 of ₱1,200.00". */
  fullDuesCentavos: number;
  periodStart: IsoDate;
  /** Last day covered by the first invoice; null for lifetime levels. */
  periodEnd: IsoDate | null;
  /** Months billed for a yearly level (1..12); null for monthly and lifetime levels. */
  monthsBilled: number | null;
  /** True when the amount is less than the full dues because of pro-rating. */
  prorated: boolean;
};

const isoDateSchema = z.iso.date();

function parseJoinDate(joinDate: IsoDate): { year: number; month: number } {
  const value = typeof joinDate === "string" ? joinDate.slice(0, 10) : "";
  if (!isoDateSchema.safeParse(value).success) throw new RangeError(`Invalid date: ${joinDate}`);
  const [year, month] = value.split("-").map(Number);
  return { year, month };
}

function assertCentavos(centavos: number): void {
  if (!Number.isSafeInteger(centavos) || centavos < 0) {
    throw new RangeError(`Dues must be a whole, non-negative number of centavos, got ${centavos}`);
  }
}

/** Months left in the calendar year, counting the join month: January -> 12, July -> 6, December -> 1. */
export function monthsLeftInCalendarYear(joinDate: IsoDate): number {
  return MONTHS_PER_YEAR + 1 - parseJoinDate(joinDate).month;
}

/**
 * `months` twelfths of `duesCentavos`, rounded to the nearest whole centavo (halves up).
 * Integer maths only, so there is no floating-point drift: floor((dues x months + 6) / 12).
 */
export function prorateCentavos(duesCentavos: number, months: number): number {
  assertCentavos(duesCentavos);
  if (!Number.isInteger(months) || months < 0 || months > MONTHS_PER_YEAR) {
    throw new RangeError(`Months must be a whole number from 0 to 12, got ${months}`);
  }
  return Math.floor((duesCentavos * months + MONTHS_PER_YEAR / 2) / MONTHS_PER_YEAR);
}

/** The first invoice for a new member: amount and period. See the module comment for the rules. */
export function firstYearDues(input: FirstYearDuesInput): FirstYearDues {
  const { duesCentavos, period, membershipYear } = input;
  assertCentavos(duesCentavos);
  parseJoinDate(input.joinDate);
  const periodStart = input.joinDate.slice(0, 10);
  const periodEnd = renewalPeriodEnd(periodStart, period, membershipYear);

  if (period === "year" && membershipYear === "calendar") {
    const monthsBilled = monthsLeftInCalendarYear(periodStart);
    const amountCentavos = prorateCentavos(duesCentavos, monthsBilled);
    return {
      amountCentavos,
      fullDuesCentavos: duesCentavos,
      periodStart,
      periodEnd,
      monthsBilled,
      prorated: amountCentavos < duesCentavos,
    };
  }

  return {
    amountCentavos: duesCentavos,
    fullDuesCentavos: duesCentavos,
    periodStart,
    periodEnd,
    monthsBilled: period === "year" ? MONTHS_PER_YEAR : null,
    prorated: false,
  };
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** "31 December 2026" from "2026-12-31" (no time zone involved: it is a calendar day). */
export function formatLongDate(date: IsoDate): string {
  const value = date.slice(0, 10);
  if (!isoDateSchema.safeParse(value).success) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = value.split("-").map(Number);
  return `${d} ${MONTH_NAMES[m - 1]} ${y}`;
}

/**
 * Plain-words explanation of a pro-rated first invoice, or null when it is not pro-rated:
 * "₱600.00 for 6 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00)".
 */
export function describeFirstYearDues(dues: FirstYearDues): string | null {
  if (!dues.prorated || dues.monthsBilled === null || dues.periodEnd === null) return null;
  const months = dues.monthsBilled === 1 ? "1 of 12 months" : `${dues.monthsBilled} of 12 months`;
  return `${formatPhp(dues.amountCentavos)} for ${months}, to ${formatLongDate(dues.periodEnd)} (full yearly dues ${formatPhp(
    dues.fullDuesCentavos,
  )})`;
}

/**
 * The join page line under a level: "First invoice: ₱600.00 for 6 of 12 months, to 31 December
 * 2026 (full yearly dues ₱1,200.00)." Null when the first invoice is the full dues. For levels an
 * officer reviews, the approval day is the join day, so the amount holds "if approved this month".
 */
export function firstInvoiceNote(dues: FirstYearDues, options: { needsReview?: boolean } = {}): string | null {
  const text = describeFirstYearDues(dues);
  if (!text) return null;
  return `First invoice: ${text}${options.needsReview ? ", if approved this month" : ""}.`;
}

/**
 * Short amount for officer screens: "₱600.00 (pro-rated: 6 of 12 months, to 31 December 2026)",
 * or just "₱1,200.00" when the first invoice is the full dues.
 */
export function firstInvoiceAmountLabel(dues: FirstYearDues): string {
  const amount = formatPhp(dues.amountCentavos);
  if (!dues.prorated || dues.monthsBilled === null || dues.periodEnd === null) return amount;
  return `${amount} (pro-rated: ${dues.monthsBilled} of 12 months, to ${formatLongDate(dues.periodEnd)})`;
}
