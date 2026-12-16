import { formatPlainDate } from "./plain-date";
import { addDays, type IsoDate } from "./dashboard";
import type { MemberStatus } from "./member-status";
import { GRACE_DAYS_DEFAULT, GRACE_DAYS_MAX } from "./organization-settings";
import { membershipAfterPayment, type CoveredPeriod, type MembershipDates } from "./payments";
import { daysUntil, type LevelPeriod } from "./renewals";

/**
 * Renewals & reminders, Complete (MEM-07-2): grace period, auto-lapse and reinstatement.
 * The daily job does the work in the database (the grace / lapse step of
 * membership.process_org_renewals() and membership.apply_invoice_to_membership() in
 * supabase/migrations/20261215031721_renewals_grace_lapse.sql) with the same rules; keep both in
 * sync. All dates are Manila calendar days ("YYYY-MM-DD").
 *
 *   active, expiry date passed (run day > expires_on)                         -> grace
 *   grace, the org's grace days are over (run day > expires_on + grace days)  -> lapsed
 *
 * Lifetime levels, members without an expiry, and anyone not active or in grace are never moved.
 */

/** The org's grace days from its settings: 0..365, 30 when missing or invalid. Mirrors membership.org_grace_days(). */
export function orgGraceDays(settings: { grace_days?: unknown } | null | undefined): number {
  const value = settings?.grace_days;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return GRACE_DAYS_DEFAULT;
  return Math.min(value, GRACE_DAYS_MAX);
}

/** Last day of the grace period: the expiry date + grace days. Mirrors membership.grace_ends_on(). */
export function graceEndsOn(expiresOn: IsoDate, graceDays: number): IsoDate {
  return addDays(expiresOn.slice(0, 10), Math.max(graceDays, 0));
}

/** The first day the member is lapsed if they still have not paid: the day after the grace ends. */
export function lapsesOn(expiresOn: IsoDate, graceDays: number): IsoDate {
  return addDays(graceEndsOn(expiresOn, graceDays), 1);
}

/** Grace days left including today (0 once lapsed). */
export function graceDaysLeft(today: IsoDate, expiresOn: IsoDate, graceDays: number): number {
  return Math.max(daysUntil(today, graceEndsOn(expiresOn, graceDays)) + 1, 0);
}

/** "Lapses tomorrow", "Lapses in 12 days", "Lapses today" (last grace day = today -> lapses tomorrow). */
export function graceLeftLabel(daysLeft: number): string {
  if (daysLeft <= 0) return "Lapses today";
  if (daysLeft === 1) return "Last grace day";
  return `${daysLeft} grace days left`;
}

// ---------------------------------------------------------------------------------------------
// Reasons written to member_status_history (same text as the SQL: grace_started_reason() and
// grace_ended_reason(), MEM-07-4). Plain words, dates as "31 Dec 2026".
// ---------------------------------------------------------------------------------------------

export function graceStartedReason(expiresOn: IsoDate): string {
  return `Grace period started: renewal not paid by the expiry date, ${formatPlainDate(expiresOn)}`;
}

export function graceEndedReason(graceDays: number, expiresOn: IsoDate): string {
  if (graceDays <= 0) {
    return `Grace period ended: renewal not paid by the expiry date, ${formatPlainDate(expiresOn)} (no grace period)`;
  }
  return `Grace period ended: renewal not paid within ${graceDays} ${graceDays === 1 ? "day" : "days"} after the expiry date, ${formatPlainDate(expiresOn)}`;
}

// ---------------------------------------------------------------------------------------------
// The step as a pure plan
// ---------------------------------------------------------------------------------------------

export type GraceCandidate = {
  id: string;
  status: MemberStatus;
  expires_on: string | null;
  levelPeriod: LevelPeriod;
};

export type StatusChange = {
  member_id: string;
  from: MemberStatus;
  to: MemberStatus;
  reason: string;
};

/**
 * The status changes one run on Manila day `today` makes for one member: none, active -> grace,
 * grace -> lapsed, or both (a member found more than the grace days after expiry goes through
 * grace, so the lifecycle never sees active -> lapsed).
 */
export function graceLapseChanges(member: GraceCandidate, graceDays: number, today: IsoDate): StatusChange[] {
  if (member.levelPeriod === "lifetime" || !member.expires_on) return [];
  if (member.status !== "active" && member.status !== "grace") return [];
  const expiresOn = member.expires_on.slice(0, 10);
  if (daysUntil(today, expiresOn) >= 0) return [];

  const changes: StatusChange[] = [];
  let status: MemberStatus = member.status;
  if (status === "active") {
    changes.push({
      member_id: member.id,
      from: "active",
      to: "grace",
      reason: graceStartedReason(expiresOn),
    });
    status = "grace";
  }
  if (status === "grace" && today > graceEndsOn(expiresOn, graceDays)) {
    changes.push({
      member_id: member.id,
      from: "grace",
      to: "lapsed",
      reason: graceEndedReason(graceDays, expiresOn),
    });
  }
  return changes;
}

/** Every change for one org's run. Applying it and planning again for the same day gives none. */
export function planGraceLapse(members: readonly GraceCandidate[], graceDays: number, today: IsoDate): StatusChange[] {
  return members.flatMap((member) => graceLapseChanges(member, graceDays, today));
}

/** The member's status after a plan (last change wins). */
export function applyStatusChanges<T extends { id: string; status: MemberStatus }>(
  members: readonly T[],
  changes: readonly StatusChange[],
): T[] {
  return members.map((member) => {
    const last = changes.filter((c) => c.member_id === member.id).at(-1);
    return last ? { ...member, status: last.to } : member;
  });
}

// ---------------------------------------------------------------------------------------------
// Reinstatement: paying the renewal of a grace or lapsed member
// ---------------------------------------------------------------------------------------------

/**
 * The member after a paid or waived invoice, with the MEM-07-2 reinstatement rule on top of
 * membershipAfterPayment(): the renewal invoice of a grace or lapsed member (its period starts the
 * day after their expiry) always makes them active again. When that period is already over (e.g.
 * a monthly member who lapsed after a long grace), the membership restarts today for one level
 * period. Mirrors membership.apply_invoice_to_membership().
 */
export function membershipAfterRenewalPayment(
  member: MembershipDates,
  period: CoveredPeriod,
  today: IsoDate,
): MembershipDates {
  const after = membershipAfterPayment(member, period, today);
  const isRenewal =
    !!member.expiresOn &&
    !!period.periodStart &&
    period.periodStart.slice(0, 10) === addDays(member.expiresOn.slice(0, 10), 1);
  if (
    (member.status === "grace" || member.status === "lapsed") &&
    after.status === member.status &&
    period.levelPeriod !== "lifetime" &&
    isRenewal
  ) {
    return membershipAfterPayment(member, { ...period, periodStart: today, periodEnd: null }, today);
  }
  return after;
}

/** The status history reason suffix for a payment: "(renewed during grace period)" / "(reinstated after lapse)". */
export function paymentReasonSuffix(from: MemberStatus, to: MemberStatus): string {
  if (to !== "active") return "";
  if (from === "grace") return " (renewed during grace period)";
  if (from === "lapsed") return " (reinstated after lapse)";
  return "";
}
