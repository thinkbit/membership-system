import { z } from "zod";

import { manilaToday, type IsoDate } from "./dashboard";
import { formatPhp } from "./money";
import { invoiceBalance, type PaymentAmount } from "./partial-payments";
import { formatPlainDate } from "./plain-date";
import { isDueForRenewal, RENEWAL_LOOKAHEAD_DAYS, type RenewalCandidate } from "./renewals";

/**
 * Renewals board (MEM-07-5): three lists of members an officer may want to remind, as of Manila
 * day `today`:
 *
 *   due     active, level that renews (not lifetime), expiring today .. today + 30 days
 *           (the same members the daily job handles: isDueForRenewal())
 *   grace   in the grace period (status grace)
 *   lapsed  status lapsed, and the latest change to lapsed happened in today's Manila month
 *
 * The database applies the same rules when it queues board reminders
 * (membership.renewal_board_segment() and send_renewal_board_reminders() in
 * supabase/migrations/20261216064121_renewals_board.sql); keep both in sync.
 */

export const BOARD_SEGMENTS = ["due", "grace", "lapsed"] as const;
export type BoardSegment = (typeof BOARD_SEGMENTS)[number];

export const boardSegmentSchema = z.enum(BOARD_SEGMENTS);

/** Template key of the outbox rows a board reminder writes. */
export const BOARD_REMINDER_TEMPLATE = "renewal.board_reminder";

/** Who may open the board: officers, plus platform admins read-only. */
export function canViewRenewalsBoard(access: string | null | undefined): boolean {
  return access === "owner" || access === "admin" || access === "treasurer" || access === "platform_admin";
}

/** Who may send a board reminder: owners and admins (treasurers see the board read-only). */
export function canSendBoardReminders(access: string | null | undefined): boolean {
  return access === "owner" || access === "admin";
}

export const BOARD_SEGMENT_TITLES: Record<BoardSegment, string> = {
  due: `Due in the next ${RENEWAL_LOOKAHEAD_DAYS} days`,
  grace: "In grace period",
  lapsed: "Lapsed this month",
};

/** How the audience is named after "N members": "in grace", "due in the next 30 days", ... */
const AUDIENCE: Record<BoardSegment, string> = {
  due: `due in the next ${RENEWAL_LOOKAHEAD_DAYS} days`,
  grace: "in grace",
  lapsed: "who lapsed this month",
};

export const BOARD_EMPTY_MESSAGES: Record<BoardSegment, string> = {
  due: `No active member's membership ends in the next ${RENEWAL_LOOKAHEAD_DAYS} days.`,
  grace: "No one is in the grace period.",
  lapsed: "No member lapsed this month.",
};

function members(n: number): string {
  return `${n.toLocaleString("en-PH")} ${n === 1 ? "member" : "members"}`;
}

/** "12 members in grace", "1 member due in the next 30 days", "3 members who lapsed this month". */
export function boardAudience(segment: BoardSegment, count: number): string {
  return `${members(count)} ${AUDIENCE[segment]}`;
}

/** The reminder button: "Send reminder to 12 members in grace". */
export function boardReminderButtonLabel(segment: BoardSegment, count: number): string {
  return `Send reminder to ${boardAudience(segment, count)}`;
}

/** After sending: "12 reminder emails queued for members in grace." */
export function boardReminderQueuedMessage(segment: BoardSegment, queued: number): string {
  if (queued === 0) return `No reminder was queued: the list "${BOARD_SEGMENT_TITLES[segment]}" is empty now.`;
  const emails = `${queued.toLocaleString("en-PH")} reminder ${queued === 1 ? "email" : "emails"}`;
  return `${emails} queued for ${queued === 1 ? "the member" : "members"} ${AUDIENCE[segment]}. They are in the Outbox; no real email is sent.`;
}

/** Message for an error from send_renewal_board_reminders(). Never shows raw database text. */
export function boardReminderErrorMessage(error: { code?: string } | null | undefined): string {
  if (error?.code === "42501") return "Only owners and admins of this organization can send reminders.";
  return "We could not queue the reminders. Please try again.";
}

/** The Manila calendar day of a timestamp. */
export function manilaDateOf(instant: string): IsoDate | null {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? null : manilaToday(date);
}

export type BoardCandidate = RenewalCandidate & {
  /** When the member last changed to lapsed (member_status_history.changed_at), if ever. */
  lapsedAt: string | null;
};

/** The board list a member belongs to on Manila day `today`, or null. Mirrors membership.renewal_board_segment(). */
export function boardSegment(member: BoardCandidate, today: IsoDate): BoardSegment | null {
  switch (member.status) {
    case "active":
      return isDueForRenewal(member, today) ? "due" : null;
    case "grace":
      return "grace";
    case "lapsed": {
      const lapsedOn = member.lapsedAt ? manilaDateOf(member.lapsedAt) : null;
      return lapsedOn !== null && lapsedOn.slice(0, 7) === today.slice(0, 7) ? "lapsed" : null;
    }
    default:
      return null;
  }
}

export type OpenInvoice = { status: string; amountCentavos: number; payments: readonly PaymentAmount[] };

/** What the member still owes: the balance of every open invoice (confirmed payments deducted). */
export function openAmountCentavos(invoices: readonly OpenInvoice[]): number {
  return invoices
    .filter((invoice) => invoice.status === "open")
    .reduce((sum, invoice) => sum + invoiceBalance(invoice.amountCentavos, invoice.payments).balanceCentavos, 0);
}

export type BoardRow = {
  memberId: string;
  memberNo: string | null;
  fullName: string;
  levelName: string;
  expiresOn: IsoDate | null;
  openAmountCentavos: number;
};

export type BoardLists = Record<BoardSegment, BoardRow[]>;

/** Sorts rows into the three lists, each by expiry date then name. */
export function buildBoardLists(
  rows: readonly (BoardRow & { candidate: BoardCandidate })[],
  today: IsoDate,
): BoardLists {
  const lists: BoardLists = { due: [], grace: [], lapsed: [] };
  for (const { candidate, ...row } of rows) {
    const segment = boardSegment(candidate, today);
    if (segment) lists[segment].push(row);
  }
  for (const segment of BOARD_SEGMENTS) {
    lists[segment].sort(
      (a, b) => (a.expiresOn ?? "").localeCompare(b.expiresOn ?? "") || a.fullName.localeCompare(b.fullName),
    );
  }
  return lists;
}

// ---------------------------------------------------------------------------------------------
// The reminder email (same text as membership.renewal_board_reminder_subject() / _text())
// ---------------------------------------------------------------------------------------------

export type BoardReminderFields = {
  orgName: string;
  memberName: string;
  memberNo: string | null;
  levelName: string;
  expiresOn: IsoDate | null;
  openAmountCentavos: number;
};

export function boardReminderSubject(segment: BoardSegment, f: Pick<BoardReminderFields, "orgName" | "expiresOn">): string {
  switch (segment) {
    case "due":
      return `Reminder: your ${f.orgName} membership ends on ${formatPlainDate(f.expiresOn)}`;
    case "grace":
      return `Reminder: your ${f.orgName} membership is in its grace period`;
    case "lapsed":
      return `Your ${f.orgName} membership has lapsed`;
  }
}

export function boardReminderText(segment: BoardSegment, f: BoardReminderFields): string {
  const membership = `Your ${f.levelName} membership with ${f.orgName}${f.memberNo ? ` (member no. ${f.memberNo})` : ""}`;
  const ended = formatPlainDate(f.expiresOn);
  const status =
    segment === "due"
      ? `${membership} ends on ${ended}. Please renew before then to keep it active.`
      : segment === "grace"
        ? `${membership} ended on ${ended} and is now in its grace period. Please renew soon to keep your membership.`
        : `${membership} has lapsed. It ended on ${ended}. Renew to have it reinstated.`;
  const amount =
    f.openAmountCentavos > 0
      ? `Amount still open: ${formatPhp(f.openAmountCentavos)}. You can pay it from your member page.`
      : "Contact us if you need your renewal invoice.";
  return [`Hi ${f.memberName},`, status, amount, `This reminder was sent by ${f.orgName}.`].join("\n\n");
}
