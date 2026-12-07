import type { MemberStatus } from "@/lib/supabase/types";

export type { MemberStatus };

/** All member statuses, in lifecycle order. Mirrors the CHECK on membership.members.status. */
export const MEMBER_STATUSES = [
  "applied",
  "pending_payment",
  "active",
  "grace",
  "lapsed",
  "suspended",
  "rejected",
  "archived",
] as const satisfies readonly MemberStatus[];

/**
 * Allowed status changes. The database enforces the same rules
 * (membership.is_valid_status_transition); keep both in sync.
 */
export const MEMBER_STATUS_TRANSITIONS: Readonly<Record<MemberStatus, readonly MemberStatus[]>> = {
  applied: ["pending_payment", "rejected"],
  pending_payment: ["active"],
  active: ["grace", "suspended", "archived"],
  grace: ["active", "lapsed"],
  lapsed: ["active", "archived"],
  suspended: ["active", "archived"],
  rejected: [],
  archived: [],
};

export const MEMBER_STATUS_LABELS: Readonly<Record<MemberStatus, string>> = {
  applied: "Applied",
  pending_payment: "Pending payment",
  active: "Active",
  grace: "Grace period",
  lapsed: "Lapsed",
  suspended: "Suspended",
  rejected: "Rejected",
  archived: "Archived",
};

export function isMemberStatus(value: unknown): value is MemberStatus {
  return typeof value === "string" && (MEMBER_STATUSES as readonly string[]).includes(value);
}

/** Statuses a member in `from` can move to next. */
export function nextStatuses(from: MemberStatus): readonly MemberStatus[] {
  return MEMBER_STATUS_TRANSITIONS[from];
}

/** True when `from -> to` is an allowed transition. Staying in the same status is not a transition. */
export function canTransition(from: MemberStatus, to: MemberStatus): boolean {
  return MEMBER_STATUS_TRANSITIONS[from].includes(to);
}

export class InvalidStatusTransitionError extends Error {
  constructor(
    readonly from: MemberStatus,
    readonly to: MemberStatus,
  ) {
    super(`Invalid member status transition: ${from} -> ${to}`);
    this.name = "InvalidStatusTransitionError";
  }
}

/** Throws InvalidStatusTransitionError unless `from -> to` is allowed. */
export function assertTransition(from: MemberStatus, to: MemberStatus): void {
  if (!canTransition(from, to)) throw new InvalidStatusTransitionError(from, to);
}

/** No further transitions are possible (rejected, archived). */
export function isTerminalStatus(status: MemberStatus): boolean {
  return MEMBER_STATUS_TRANSITIONS[status].length === 0;
}

/** Statuses that count as "in good standing" (verify page, directory, member benefits). */
export function isInGoodStanding(status: MemberStatus): boolean {
  return status === "active" || status === "grace";
}
