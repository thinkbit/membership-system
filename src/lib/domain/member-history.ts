import type { MemberStatus } from "./member-status";

/**
 * Member status history timeline (MEM-05-2): who made each change and how its time is shown.
 * Rows come from membership.member_status_history (written by a trigger on every status change).
 */

export type StatusHistoryRow = {
  id: string;
  from_status: MemberStatus | null;
  to_status: MemberStatus;
  reason: string | null;
  changed_by: string | null;
  changed_at: string;
};

export type StatusHistoryEntry = StatusHistoryRow & { actor: string };

export type ActorProfile = { id: string; display_name: string | null; email: string | null };

/**
 * Name shown for who made a change. No user means an automatic job (renewals, auto-lapse,
 * auto-approval); a user whose profile the viewer cannot read (a former officer) shows generically.
 */
export function actorLabel(changedBy: string | null, profiles: ReadonlyMap<string, ActorProfile>): string {
  if (!changedBy) return "System (automatic)";
  const profile = profiles.get(changedBy);
  const name = profile?.display_name?.trim() || profile?.email?.trim();
  return name || "A former officer";
}

/** Newest first (stable for equal times); adds the actor's name. */
export function buildStatusTimeline(
  rows: readonly StatusHistoryRow[],
  profiles: ReadonlyMap<string, ActorProfile>,
): StatusHistoryEntry[] {
  return [...rows]
    .sort(
      (a, b) =>
        Date.parse(b.changed_at) - Date.parse(a.changed_at) ||
        // Changes made in one transaction share a time: the creation row is the oldest.
        Number(a.from_status === null) - Number(b.from_status === null),
    )
    .map((row) => ({ ...row, actor: actorLabel(row.changed_by, profiles) }));
}

/** "15 Dec 2026, 2:30 PM" in Asia/Manila. */
export function formatManilaDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  }).format(date);
}
