import { z } from "zod";

import { MEMBER_STATUSES, type MemberStatus } from "./member-status";

/**
 * Officer dashboard KPIs (MEM-10): who may see them, and the Manila calendar math behind
 * "renewals due in 30 days" and "dues collected this month / this year".
 *
 * The Philippines has used UTC+8 all year since 1978 (no daylight saving), so Manila dates are
 * computed with a fixed +8 hour offset: exact and independent of the server's time zone.
 */

/** Org officers see the dashboard; platform admins see it read-only. Members never do. */
export const DASHBOARD_VIEWER_ACCESS = ["owner", "admin", "treasurer", "platform_admin"] as const;

export function canViewDashboard(access: string | null | undefined): boolean {
  return DASHBOARD_VIEWER_ACCESS.some((a) => a === access);
}

export const MANILA_UTC_OFFSET_HOURS = 8;
const OFFSET_MS = MANILA_UTC_OFFSET_HOURS * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How far ahead the renewals-due KPI looks (days, today included). */
export const RENEWAL_WINDOW_DAYS = 30;

/** A calendar date as "YYYY-MM-DD". */
export type IsoDate = string;

/** Half-open time range [start, end) as UTC ISO timestamps, ready for timestamptz params. */
export type Period = { start: string; end: string };

const isoDateSchema = z.iso.date();

function assertValidInstant(now: Date): void {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError("Expected a valid Date");
  }
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** Calendar parts of `now` as seen in Manila. */
export function manilaDateParts(now: Date): { year: number; month: number; day: number } {
  assertValidInstant(now);
  const shifted = new Date(now.getTime() + OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** Today's date in Manila, e.g. 2026-12-31T16:30Z -> "2027-01-01". */
export function manilaToday(now: Date): IsoDate {
  const { year, month, day } = manilaDateParts(now);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Calendar arithmetic on "YYYY-MM-DD" (handles month and year ends, leap years). */
export function addDays(date: IsoDate, days: number): IsoDate {
  if (!isoDateSchema.safeParse(date).success) throw new RangeError(`Invalid date: ${date}`);
  if (!Number.isInteger(days)) throw new RangeError(`Days must be an integer, got ${days}`);
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS);
  return `${pad(next.getUTCFullYear(), 4)}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** The UTC instant of midnight Manila on the given calendar day. */
function manilaMidnightUtc(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day) - OFFSET_MS).toISOString();
}

/**
 * Renewals due: expiry dates from today through today + 29 days (Manila), i.e. the next 30
 * calendar days including today. Members who already expired are in grace or lapsed, not "due".
 */
export function renewalWindow(now: Date, days = RENEWAL_WINDOW_DAYS): { from: IsoDate; to: IsoDate } {
  if (!Number.isInteger(days) || days < 1) throw new RangeError(`Days must be a positive integer, got ${days}`);
  const from = manilaToday(now);
  return { from, to: addDays(from, days - 1) };
}

/** True when a member counts towards the renewals-due KPI on Manila day `today`. */
export function isRenewalDue(
  member: { status: MemberStatus; expires_on: string | null },
  today: IsoDate,
  days = RENEWAL_WINDOW_DAYS,
): boolean {
  if (member.status !== "active" || !member.expires_on) return false;
  const expires = member.expires_on.slice(0, 10);
  return expires >= today && expires <= addDays(today, days - 1);
}

/** This Manila calendar month as [first day 00:00 Manila, first day of next month 00:00 Manila). */
export function manilaMonthPeriod(now: Date): Period {
  const { year, month } = manilaDateParts(now);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { start: manilaMidnightUtc(year, month, 1), end: manilaMidnightUtc(nextYear, nextMonth, 1) };
}

/** This Manila calendar year as [1 Jan 00:00 Manila, 1 Jan next year 00:00 Manila). */
export function manilaYearPeriod(now: Date): Period {
  const { year } = manilaDateParts(now);
  return { start: manilaMidnightUtc(year, 1, 1), end: manilaMidnightUtc(year + 1, 1, 1) };
}

/** True when `instant` (a timestamp) falls in the half-open period. */
export function isInPeriod(instant: string | Date, period: Period): boolean {
  const t = new Date(instant).getTime();
  if (Number.isNaN(t)) return false;
  return t >= new Date(period.start).getTime() && t < new Date(period.end).getTime();
}

/**
 * Dues collected: sum of CONFIRMED payments whose confirmation time falls in the period. Mirrors
 * membership.dues_collected_centavos(), which does the same sum in the database for the dashboard.
 */
export function sumConfirmedDues(
  payments: readonly { amount_centavos: number; status: string; confirmed_at: string | null }[],
  period: Period,
): number {
  let total = 0;
  for (const p of payments) {
    if (p.status === "confirmed" && p.confirmed_at && isInPeriod(p.confirmed_at, period)) {
      total += p.amount_centavos;
    }
  }
  return total;
}

/**
 * Server-side check of what the dues RPC returns. PostgREST sends bigint as a JSON number (or a
 * string for very large values); anything else, or a negative or non-integer, is rejected.
 */
export const centavosResultSchema = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export type StatusCount = { status: MemberStatus; count: number };

/** Counts for every status in lifecycle order (missing statuses are 0) plus the total. */
export function buildStatusCounts(counts: Partial<Record<MemberStatus, number | null | undefined>>): {
  byStatus: StatusCount[];
  total: number;
} {
  const byStatus = MEMBER_STATUSES.map((status) => {
    const n = counts[status];
    return { status, count: typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 };
  });
  return { byStatus, total: byStatus.reduce((sum, s) => sum + s.count, 0) };
}

/** "December 2026" for a month period, in Manila. */
export function formatPeriodMonth(now: Date): string {
  const { year, month } = manilaDateParts(now);
  return new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

/** "9 Dec" style short date for a "YYYY-MM-DD" value (no time zone shift). */
export function formatShortDate(date: IsoDate): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}
