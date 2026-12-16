import { z } from "zod";

import { addDays, manilaDateParts, type IsoDate } from "./dashboard";

/**
 * Officer dashboard reports (MEM-10-2): new vs lapsed members per month, retention and dues ageing.
 *
 * The numbers are computed in the database (membership.dashboard_member_flow / _retention /
 * _dues_ageing). This file holds the same rules in TypeScript, for the unit tests and the screen:
 * which bucket an overdue invoice falls in, the retention formula, Manila month labels, and the
 * zod checks of what the functions return.
 */

/** How many months the new-vs-lapsed chart shows, the current Manila month included. */
export const MEMBER_FLOW_MONTHS = 12;

// ---------------------------------------------------------------------------------------------
// Dues ageing
// ---------------------------------------------------------------------------------------------

export const AGEING_BUCKETS = ["0-30", "31-60", "over-60"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export const AGEING_BUCKET_LABELS: Record<AgeingBucket, string> = {
  "0-30": "0–30 days overdue",
  "31-60": "31–60 days overdue",
  "over-60": "Over 60 days overdue",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDayNumber(date: IsoDate): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = date.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  // Reject impossible dates such as 2031-02-30 (Date.UTC would roll them over).
  if (addDays(date, 0) !== date || Number.isNaN(t)) throw new RangeError(`Invalid date: ${date}`);
  return Math.round(t / DAY_MS);
}

/** Whole calendar days from `dueOn` to `today` (both Manila dates). Negative when not yet due. */
export function daysOverdue(dueOn: IsoDate, today: IsoDate): number {
  return isoDayNumber(today) - isoDayNumber(dueOn);
}

/**
 * The ageing bucket of an open invoice, or null when it is not overdue (due today or later).
 * 1–30 days late -> "0-30", 31–60 -> "31-60", 61 or more -> "over-60".
 */
export function ageingBucket(days: number): AgeingBucket | null {
  if (!Number.isInteger(days)) throw new RangeError(`Days must be an integer, got ${days}`);
  if (days <= 0) return null;
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  return "over-60";
}

export type AgeingRow = { bucket: AgeingBucket; invoiceCount: number; totalCentavos: number };

/**
 * Buckets a list of invoices the way membership.dashboard_dues_ageing() does: only `open`
 * invoices whose due date is before `today`. Always returns the three buckets in order.
 */
export function bucketOverdueInvoices(
  invoices: readonly { status: string; due_on: IsoDate; amount_centavos: number }[],
  today: IsoDate,
): AgeingRow[] {
  const rows = new Map<AgeingBucket, AgeingRow>(
    AGEING_BUCKETS.map((bucket) => [bucket, { bucket, invoiceCount: 0, totalCentavos: 0 }]),
  );
  for (const invoice of invoices) {
    if (invoice.status !== "open") continue;
    const bucket = ageingBucket(daysOverdue(invoice.due_on, today));
    if (!bucket) continue;
    const row = rows.get(bucket)!;
    row.invoiceCount += 1;
    row.totalCentavos += invoice.amount_centavos;
  }
  return AGEING_BUCKETS.map((bucket) => rows.get(bucket)!);
}

export function ageingTotals(rows: readonly AgeingRow[]): { invoiceCount: number; totalCentavos: number } {
  return rows.reduce(
    (sum, row) => ({
      invoiceCount: sum.invoiceCount + row.invoiceCount,
      totalCentavos: sum.totalCentavos + row.totalCentavos,
    }),
    { invoiceCount: 0, totalCentavos: 0 },
  );
}

// ---------------------------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------------------------

/** Renewed / due, between 0 and 1. Null when nobody was due (there is no rate to show). */
export function retentionRate(renewed: number, due: number): number | null {
  if (!Number.isInteger(renewed) || !Number.isInteger(due) || renewed < 0 || due < 0) {
    throw new RangeError(`Counts must be non-negative integers, got ${renewed} / ${due}`);
  }
  if (renewed > due) throw new RangeError(`Renewed (${renewed}) cannot be more than due (${due})`);
  return due === 0 ? null : renewed / due;
}

/**
 * 0.4444 -> "44.4%", 1 -> "100%", 0 -> "0%". One decimal, trailing ".0" dropped. Only exactly 1
 * shows "100%" and only exactly 0 shows "0%": 2,499 of 2,500 is "99.9%", 1 of 2,500 is "0.1%".
 */
export function formatPercent(rate: number): string {
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new RangeError(`Rate must be 0..1, got ${rate}`);
  const rounded = Math.round(rate * 1000);
  const tenths = rate > 0 && rate < 1 ? Math.min(999, Math.max(1, rounded)) : rounded;
  const whole = Math.floor(tenths / 10);
  const decimal = tenths % 10;
  return decimal === 0 ? `${whole}%` : `${whole}.${decimal}%`;
}

/** The retention window for Manila day `today`: the 12 months before it, today excluded. */
export function retentionWindow(today: IsoDate): { from: IsoDate; to: IsoDate } {
  isoDayNumber(today);
  const [y, m, d] = today.split("-").map(Number);
  // Same as Postgres `date - interval '12 months'`: same day a year earlier, clamped (29 Feb -> 28 Feb).
  const lastDay = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  const from = `${String(y - 1).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
  return { from, to: addDays(today, -1) };
}

// ---------------------------------------------------------------------------------------------
// Months (Asia/Manila)
// ---------------------------------------------------------------------------------------------

/** First days ("YYYY-MM-01") of the `count` Manila months ending with the month of `now`, oldest first. */
export function lastMonths(now: Date, count = MEMBER_FLOW_MONTHS): IsoDate[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`Count must be a positive integer, got ${count}`);
  const { year, month } = manilaDateParts(now);
  const months: IsoDate[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const index = year * 12 + (month - 1) - i;
    const y = Math.floor(index / 12);
    const mo = (index % 12) + 1;
    months.push(`${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-01`);
  }
  return months;
}

function monthDate(month: IsoDate): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1));
}

/** "2026-12-01" -> "Dec" (axis label). */
export function formatMonthShort(month: IsoDate): string {
  return new Intl.DateTimeFormat("en-PH", { month: "short", timeZone: "UTC" }).format(monthDate(month));
}

/** "2026-12-01" -> "December 2026" (table rows, screen readers). */
export function formatMonthLong(month: IsoDate): string {
  return new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthDate(month));
}

// ---------------------------------------------------------------------------------------------
// Member flow
// ---------------------------------------------------------------------------------------------

export type MemberFlowMonth = { month: IsoDate; newMembers: number; lapsedMembers: number };

/** True when the chart has nothing to draw (no new and no lapsed members in any month). */
export function isMemberFlowEmpty(rows: readonly MemberFlowMonth[]): boolean {
  return rows.every((r) => r.newMembers === 0 && r.lapsedMembers === 0);
}

/**
 * A "nice" top for the chart's value axis (1, 2, 5 x 10^n) and its gridline steps, so the bars
 * use most of the height and the gridlines are round numbers. `max` 0 gives a 0..1 axis.
 */
export function chartScale(max: number): { top: number; ticks: number[] } {
  if (!Number.isFinite(max) || max < 0) throw new RangeError(`Max must be a non-negative number, got ${max}`);
  if (max <= 1) return { top: 1, ticks: [0, 1] };
  const roughStep = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].map((f) => f * magnitude).find((s) => s >= roughStep)!;
  const wholeStep = Math.max(1, Math.round(step));
  const top = Math.ceil(max / wholeStep) * wholeStep;
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += wholeStep) ticks.push(t);
  return { top, ticks };
}

// ---------------------------------------------------------------------------------------------
// Checks of what the database functions return (server side)
// ---------------------------------------------------------------------------------------------

const count = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const isoDate = z.iso.date();

export const memberFlowRowsSchema = z
  .array(
    z.object({
      month: isoDate,
      new_members: count,
      lapsed_members: count,
    }),
  )
  .max(MEMBER_FLOW_MONTHS)
  .transform((rows) =>
    rows.map((r) => ({ month: r.month, newMembers: r.new_members, lapsedMembers: r.lapsed_members })),
  );

export const retentionRowsSchema = z
  .array(
    z.object({
      window_start: isoDate,
      window_end: isoDate,
      due_members: count,
      renewed_members: count,
    }),
  )
  .length(1)
  .transform(([r]) => ({ from: r.window_start, to: r.window_end, due: r.due_members, renewed: r.renewed_members }))
  .refine((r) => r.renewed <= r.due, "renewed cannot exceed due");

export const ageingRowsSchema = z
  .array(
    z.object({
      bucket: z.enum(AGEING_BUCKETS),
      invoice_count: count,
      total_centavos: count,
    }),
  )
  .transform((rows) =>
    rows.map((r) => ({ bucket: r.bucket, invoiceCount: r.invoice_count, totalCentavos: r.total_centavos })),
  )
  .refine(
    (rows) => rows.length === AGEING_BUCKETS.length && rows.every((r, i) => r.bucket === AGEING_BUCKETS[i]),
    "expected the three ageing buckets in order",
  );

/**
 * Lines the database rows up with the 12 Manila months ending with `now` (zeros for any month the
 * database did not return, e.g. when the server's month changed between the two clocks).
 */
export function alignMemberFlow(rows: readonly MemberFlowMonth[], now: Date): MemberFlowMonth[] {
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return lastMonths(now).map((month) => byMonth.get(month) ?? { month, newMembers: 0, lapsedMembers: 0 });
}

// ---------------------------------------------------------------------------------------------
// Report date (MEM-10-3): "?asOf=YYYY-MM-DD" on the dashboard
// ---------------------------------------------------------------------------------------------

/** Earliest report date the dashboard accepts. */
export const REPORT_DATE_MIN: IsoDate = "2000-01-01";

export type ReportDateResult = {
  /** The Manila date the reports are computed for; null = today (the database default). */
  asOf: IsoDate | null;
  /** What the officer typed, to show it again in the field. */
  value: string;
  /** A plain sentence when the date was refused (the reports then show today). */
  error: string | null;
};

/**
 * The report date from the query string. Missing or today -> null (today). A crafted value (an
 * array, an impossible date like 2026-02-30, text, a future date or one before 2000) is refused
 * with a plain message and the reports fall back to today, so a bad link never crashes the page.
 */
export function parseReportDate(raw: string | string[] | undefined, today: IsoDate): ReportDateResult {
  isoDayNumber(today);
  if (raw === undefined) return { asOf: null, value: "", error: null };
  if (Array.isArray(raw)) {
    return { asOf: null, value: "", error: "Choose one report date. Showing today's figures instead." };
  }
  const value = raw.trim().slice(0, 32);
  if (value === "") return { asOf: null, value: "", error: null };
  let valid = false;
  try {
    isoDayNumber(value);
    valid = true;
  } catch {
    valid = false;
  }
  if (!valid) {
    return {
      asOf: null,
      value,
      error: "Enter the report date as a real calendar date (YYYY-MM-DD). Showing today's figures instead.",
    };
  }
  if (value > today) {
    return { asOf: null, value, error: "The report date cannot be after today. Showing today's figures instead." };
  }
  if (value < REPORT_DATE_MIN) {
    return {
      asOf: null,
      value,
      error: "The report date cannot be before 1 January 2000. Showing today's figures instead.",
    };
  }
  return { asOf: value === today ? null : value, value, error: null };
}

/** Noon in Manila on `date`, as an instant: the "now" of a report computed for that day. */
export function manilaNoon(date: IsoDate): Date {
  isoDayNumber(date);
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12 - 8));
}

// ---------------------------------------------------------------------------------------------
// Plain notes for thin data (MEM-10-4)
// ---------------------------------------------------------------------------------------------

/** Below this many members due to renew, the retention rate gets a "small numbers" note. */
export const RETENTION_SMALL_SAMPLE = 20;

/**
 * One or two plain sentences under the retention rate when the numbers are easy to misread:
 * nobody renewed yet, or so few members were due that one renewal moves the rate a lot.
 * Null when the rate speaks for itself.
 */
export function retentionNote(renewed: number, due: number): string | null {
  retentionRate(renewed, due); // validates the counts
  if (due === 0) return null;
  const notes: string[] = [];
  if (renewed === 0) {
    notes.push(
      due === 1
        ? "The member whose membership ended has not paid for the next period yet (or is still in the grace period)."
        : `None of the ${due.toLocaleString("en-PH")} members whose membership ended has paid for the next period yet (members still in the grace period count as not renewed).`,
    );
  }
  if (due < RETENTION_SMALL_SAMPLE) {
    const step = formatPercent(1 / due).replace("%", "");
    notes.push(
      due === 1
        ? "Only 1 member was due to renew, so the rate is either 0% or 100%."
        : `Only ${due.toLocaleString("en-PH")} members were due to renew, so each renewal moves the rate by about ${step} percentage points.`,
    );
  }
  return notes.length > 0 ? notes.join(" ") : null;
}

/**
 * Plain sentences under the new-vs-lapsed chart that explain sparse data: no one joined, no one
 * lapsed, or most months are empty. Empty array when every month has something.
 */
export function memberFlowNotes(rows: readonly MemberFlowMonth[]): string[] {
  if (rows.length === 0 || isMemberFlowEmpty(rows)) return [];
  const totalNew = rows.reduce((s, r) => s + r.newMembers, 0);
  const totalLapsed = rows.reduce((s, r) => s + r.lapsedMembers, 0);
  const emptyMonths = rows.filter((r) => r.newMembers === 0 && r.lapsedMembers === 0).length;
  const notes: string[] = [];
  if (totalNew === 0) {
    notes.push("No one joined in these 12 months. A member counts as new in the month their first payment is confirmed.");
  }
  if (totalLapsed === 0) {
    notes.push("No one lapsed in these 12 months. A member lapses when the grace period ends without payment.");
  }
  if (emptyMonths > 0) {
    notes.push(
      emptyMonths === 1
        ? "1 month had no new or lapsed members, so it has no bars."
        : `${emptyMonths} of the ${rows.length} months had no new or lapsed members, so they have no bars.`,
    );
  }
  return notes;
}
