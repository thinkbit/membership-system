import { z } from "zod";

import { addDays, manilaToday, type IsoDate } from "./dashboard";
import type { MemberStatus } from "./member-status";
import type { MembershipYear } from "./organization-settings";

/**
 * Renewals & reminders (MEM-07-1): who is due, the 30/7/0-day reminder milestones and the renewal
 * period. The daily job runs in the database (membership.process_org_renewals() in
 * supabase/migrations/20261210121535_renewals_core.sql) with the same rules; keep both in sync.
 * The screen uses these to explain what the job did and will do. All dates are Manila calendar
 * days ("YYYY-MM-DD").
 */

/** The job looks this many days ahead: members expiring today .. today + 30 are due. */
export const RENEWAL_LOOKAHEAD_DAYS = 30;

/** Days before expiry when a reminder email is queued. */
export const REMINDER_MILESTONES = [30, 7, 0] as const;
export type ReminderMilestone = (typeof REMINDER_MILESTONES)[number];

export type LevelPeriod = "year" | "month" | "lifetime";

/** Who may run the job for their org from the Renewals screen. */
export const RENEWAL_RUNNER_ROLES = ["owner", "admin", "treasurer"] as const;

export function canRunRenewals(access: string | null | undefined): boolean {
  return RENEWAL_RUNNER_ROLES.some((role) => role === access);
}

/** Who may open the Renewals screen: officers, plus platform admins read-only. */
export function canViewRenewals(access: string | null | undefined): boolean {
  return canRunRenewals(access) || access === "platform_admin";
}

const isoDateSchema = z.iso.date();

function toUtcMs(date: IsoDate): number {
  const value = date.slice(0, 10);
  if (!isoDateSchema.safeParse(value).success) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = value.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole calendar days from `today` until `expiresOn` (negative once expired). */
export function daysUntil(today: IsoDate, expiresOn: IsoDate): number {
  return Math.round((toUtcMs(expiresOn) - toUtcMs(today)) / 86_400_000);
}

/**
 * The reminder milestone a member is at: 30..8 days left -> 30, 7..1 -> 7, 0 -> 0, otherwise
 * null. A daily run hits 30, 7 and 0 exactly; after a missed day the milestone that was due is
 * still sent (once), never one that has already been overtaken. Mirrors membership.renewal_milestone().
 */
export function reminderMilestone(daysLeft: number): ReminderMilestone | null {
  if (!Number.isInteger(daysLeft) || daysLeft < 0 || daysLeft > RENEWAL_LOOKAHEAD_DAYS) return null;
  if (daysLeft === 0) return 0;
  if (daysLeft <= 7) return 7;
  return 30;
}

/** The Manila day a milestone falls on for an expiry date (30 days before, 7 days before, the day itself). */
export function milestoneDate(expiresOn: IsoDate, milestone: ReminderMilestone): IsoDate {
  return addDays(expiresOn.slice(0, 10), -milestone);
}

export type RenewalCandidate = {
  status: MemberStatus;
  expires_on: string | null;
  levelPeriod: LevelPeriod;
};

/**
 * True when the job handles this member on Manila day `today`: active, on a level that expires
 * (not lifetime), expiring today or within the next 30 days. Archived, suspended, grace, lapsed and
 * not-yet-active members are never due.
 */
export function isDueForRenewal(member: RenewalCandidate, today: IsoDate): boolean {
  if (member.status !== "active" || member.levelPeriod === "lifetime" || !member.expires_on) return false;
  const days = daysUntil(today, member.expires_on);
  return days >= 0 && days <= RENEWAL_LOOKAHEAD_DAYS;
}

/** The renewal invoice covers the period starting the day after expiry. */
export function renewalPeriodStart(expiresOn: IsoDate): IsoDate {
  return addDays(expiresOn.slice(0, 10), 1);
}

/**
 * Last day of the renewal period (same rules as the first invoice): month +1 month -1 day; year:
 * 31 December for calendar-year orgs, else +1 year -1 day; lifetime: null. Month arithmetic clamps
 * to the month's last day like Postgres (31 Jan + 1 month = 28/29 Feb). Mirrors membership.renewal_period_end().
 */
export function renewalPeriodEnd(
  periodStart: IsoDate,
  period: LevelPeriod,
  membershipYear: MembershipYear,
): IsoDate | null {
  const start = periodStart.slice(0, 10);
  toUtcMs(start); // validates
  const [y, m, d] = start.split("-").map(Number);
  const plusMonths = (months: number): IsoDate => {
    const targetMonth = m - 1 + months;
    const year = y + Math.floor(targetMonth / 12);
    const month = ((targetMonth % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const day = Math.min(d, lastDay);
    return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };
  switch (period) {
    case "month":
      return addDays(plusMonths(1), -1);
    case "year":
      return membershipYear === "calendar" ? `${String(y).padStart(4, "0")}-12-31` : addDays(plusMonths(12), -1);
    case "lifetime":
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The job as a pure plan (same decisions as the SQL), for tests and the screen
// ---------------------------------------------------------------------------------------------

export type InvoiceStatus = "open" | "paid" | "waived" | "void";

export type PlanMember = RenewalCandidate & { id: string; dues_centavos: number };
export type PlanInvoice = { member_id: string; period_start: string | null; status: InvoiceStatus };
export type PlanReminder = { member_id: string; expires_on: string; milestone: ReminderMilestone };

export type PlannedInvoice = {
  member_id: string;
  amount_centavos: number;
  due_on: IsoDate;
  period_start: IsoDate;
  period_end: IsoDate | null;
};
export type PlannedReminder = PlanReminder & { days_left: number };

export type RenewalPlan = { invoices: PlannedInvoice[]; reminders: PlannedReminder[] };

/** The renewal invoice the job uses for a period: a live one first, else any (void / waived). */
export function findRenewalInvoice<T extends PlanInvoice>(
  invoices: readonly T[],
  memberId: string,
  periodStart: IsoDate,
): T | undefined {
  const forPeriod = invoices.filter((i) => i.member_id === memberId && i.period_start?.slice(0, 10) === periodStart);
  return forPeriod.find((i) => i.status === "open" || i.status === "paid") ?? forPeriod[0];
}

/**
 * What one run on Manila day `today` creates, given what already exists:
 *   - an open renewal invoice per due member, unless one exists for that period (any status);
 *   - a reminder at the member's current milestone, only while the renewal invoice is open and that
 *     milestone was not sent yet for this expiry date.
 * Applying the plan and planning again for the same day gives an empty plan (idempotent).
 */
export function planRenewalRun(input: {
  today: IsoDate;
  membershipYear: MembershipYear;
  members: readonly PlanMember[];
  invoices: readonly PlanInvoice[];
  reminders: readonly PlanReminder[];
}): RenewalPlan {
  const plan: RenewalPlan = { invoices: [], reminders: [] };
  for (const member of input.members) {
    if (!isDueForRenewal(member, input.today) || !member.expires_on) continue;
    const expiresOn = member.expires_on.slice(0, 10);
    const periodStart = renewalPeriodStart(expiresOn);

    const existing = findRenewalInvoice(input.invoices, member.id, periodStart);
    let invoiceStatus: InvoiceStatus;
    if (existing) {
      invoiceStatus = existing.status;
    } else {
      plan.invoices.push({
        member_id: member.id,
        amount_centavos: member.dues_centavos,
        due_on: expiresOn,
        period_start: periodStart,
        period_end: renewalPeriodEnd(periodStart, member.levelPeriod, input.membershipYear),
      });
      invoiceStatus = "open";
    }

    const daysLeft = daysUntil(input.today, expiresOn);
    const milestone = reminderMilestone(daysLeft);
    if (milestone === null || invoiceStatus !== "open") continue;
    const alreadySent = input.reminders.some(
      (r) => r.member_id === member.id && r.expires_on.slice(0, 10) === expiresOn && r.milestone === milestone,
    );
    if (!alreadySent) {
      plan.reminders.push({ member_id: member.id, expires_on: expiresOn, milestone, days_left: daysLeft });
    }
  }
  return plan;
}

/**
 * The next reminder still to come for a member (milestone and its Manila date), or null when all
 * are sent or the expiry is past. Used by the screen's "Next reminder" column.
 */
export function nextReminder(
  today: IsoDate,
  expiresOn: IsoDate,
  sent: readonly ReminderMilestone[],
): { milestone: ReminderMilestone; on: IsoDate } | null {
  const daysLeft = daysUntil(today, expiresOn);
  if (daysLeft < 0) return null;
  for (const milestone of REMINDER_MILESTONES) {
    if (sent.includes(milestone)) continue;
    const current = reminderMilestone(daysLeft);
    // Overtaken milestones (a later one is already due or sent) are skipped, as in the job.
    if (milestone > daysLeft && current !== milestone) continue;
    const on = milestone >= daysLeft ? today : milestoneDate(expiresOn, milestone);
    return { milestone, on };
  }
  return null;
}

export const MILESTONE_LABELS: Record<ReminderMilestone, string> = {
  30: "30 days before",
  7: "7 days before",
  0: "On the expiry date",
};

/** "Expires today", "Expires tomorrow", "Expires in 12 days". */
export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft === 0) return "Expires today";
  if (daysLeft === 1) return "Expires tomorrow";
  if (daysLeft < 0) return daysLeft === -1 ? "Expired yesterday" : `Expired ${-daysLeft} days ago`;
  return `Expires in ${daysLeft} days`;
}

/** Today in Manila; re-exported so pages import one module. */
export { manilaToday };

// ---------------------------------------------------------------------------------------------
// Running the job from the screen
// ---------------------------------------------------------------------------------------------

/** Shape of run_org_renewals() / process_org_renewals() results. */
export const renewalRunResultSchema = z.object({
  run_on: z.iso.date(),
  invoices_created: z.number().int().nonnegative(),
  reminders_queued: z.number().int().nonnegative(),
  // MEM-07-2: grace / lapse step (0 when an older database does not return them).
  moved_to_grace: z.number().int().nonnegative().default(0),
  lapsed: z.number().int().nonnegative().default(0),
  failures: z.number().int().nonnegative(),
});
export type RenewalRunResult = z.infer<typeof renewalRunResultSchema>;

export function parseRenewalRunResult(data: unknown): RenewalRunResult | null {
  const parsed = renewalRunResultSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-PH")} ${n === 1 ? one : many}`;
}

/** Confirmation after a run, e.g. "Renewals for 10 Dec 2026: 2 invoices created, 3 reminders queued." */
export function runSummary(input: z.input<typeof renewalRunResultSchema>, formatDate: (d: string) => string): string {
  const result = { ...input, moved_to_grace: input.moved_to_grace ?? 0, lapsed: input.lapsed ?? 0 };
  const parts = [
    `${plural(result.invoices_created, "renewal invoice", "renewal invoices")} created`,
    `${plural(result.reminders_queued, "reminder", "reminders")} queued`,
  ];
  if (result.moved_to_grace > 0) parts.push(`${plural(result.moved_to_grace, "member", "members")} moved to grace`);
  if (result.lapsed > 0) parts.push(`${plural(result.lapsed, "member", "members")} lapsed`);
  if (result.failures > 0) parts.push(`${plural(result.failures, "member", "members")} skipped after an error`);
  const nothing =
    result.invoices_created === 0 &&
    result.reminders_queued === 0 &&
    result.moved_to_grace === 0 &&
    result.lapsed === 0 &&
    result.failures === 0;
  return `Renewals for ${formatDate(result.run_on)}: ${
    nothing
      ? "nothing new to do. Everyone due already has their invoice and today's reminder, and no one's status changes today."
      : `${parts.join(", ")}.`
  }`;
}

/** Message for an error from run_org_renewals(). Never shows raw database text. */
export function renewalRunErrorMessage(error: { code?: string } | null | undefined): string {
  if (error?.code === "42501") return "Only owners, admins and treasurers of this organization can run renewals.";
  return "We could not run renewals. Please try again.";
}
