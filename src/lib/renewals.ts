import type { IsoDate } from "@/lib/domain/dashboard";
import { addDays } from "@/lib/domain/dashboard";
import {
  daysUntil,
  findRenewalInvoice,
  nextReminder,
  renewalPeriodStart,
  RENEWAL_LOOKAHEAD_DAYS,
  type InvoiceStatus,
  type ReminderMilestone,
} from "@/lib/domain/renewals";
import { graceDaysLeft, graceEndsOn } from "@/lib/domain/grace-lapse";
import { RENEWAL_REMINDER_TEMPLATE, renewalReminderEmail } from "@/lib/domain/renewal-reminder-email";
import { createClient } from "@/lib/supabase/server";
import type { MemberStatus, Tables } from "@/lib/supabase/types";

/** Thrown when the renewals overview cannot be read. The page shows its error state. */
export class RenewalsLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load renewals.");
    this.name = "RenewalsLoadError";
  }
}

export type RenewalRow = {
  memberId: string;
  memberNo: string | null;
  fullName: string;
  levelName: string;
  expiresOn: IsoDate;
  daysLeft: number;
  invoice: { invoiceNo: string; amountCentavos: number; status: InvoiceStatus } | null;
  remindersSent: ReminderMilestone[];
  next: { milestone: ReminderMilestone; on: IsoDate } | null;
};

export type RenewalRun = Pick<
  Tables<"renewal_runs">,
  | "id"
  | "run_on"
  | "trigger"
  | "invoices_created"
  | "reminders_queued"
  | "moved_to_grace"
  | "lapsed"
  | "failures"
  | "created_at"
>;

/** MEM-07-2: a member in their grace period, with the day they lapse if they still do not pay. */
export type GraceRow = {
  memberId: string;
  memberNo: string | null;
  fullName: string;
  levelName: string;
  expiresOn: IsoDate;
  graceEndsOn: IsoDate;
  graceDaysLeft: number;
  invoice: { invoiceNo: string; amountCentavos: number; status: InvoiceStatus } | null;
};

/** MEM-07-2: a recent grace / lapse / reinstatement entry from member_status_history. */
export type StatusChangeRow = {
  id: string;
  memberId: string;
  fullName: string;
  memberNo: string | null;
  fromStatus: MemberStatus | null;
  toStatus: MemberStatus;
  reason: string | null;
  changedAt: string;
};

export type RenewalsOverview = {
  today: IsoDate;
  graceDays: number;
  due: RenewalRow[];
  grace: GraceRow[];
  changes: StatusChangeRow[];
  runs: RenewalRun[];
};

/** How many recent grace / lapse / reinstatement changes the overview shows. */
export const STATUS_CHANGES_LIMIT = 10;

/** Most members a single overview lists (a 30-day window rarely holds more). */
export const RENEWALS_LIST_LIMIT = 500;

/**
 * Members the daily job handles on Manila day `today` (active, non-lifetime level, expiring today
 * .. today + 30), with their renewal invoice and the reminders already sent, plus the last runs.
 * Every query filters by `orgId` and runs under the caller's RLS (officers and platform admins).
 */
export async function getRenewalsOverview(orgId: string, today: IsoDate, graceDays: number): Promise<RenewalsOverview> {
  const supabase = await createClient();
  const until = addDays(today, RENEWAL_LOOKAHEAD_DAYS);

  const [levelsRes, runsRes] = await Promise.all([
    supabase.from("membership_levels").select("id, name, period").eq("org_id", orgId),
    supabase
      .from("renewal_runs")
      .select("id, run_on, trigger, invoices_created, reminders_queued, moved_to_grace, lapsed, failures, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  if (levelsRes.error) throw new RenewalsLoadError(levelsRes.error.code);
  if (runsRes.error) throw new RenewalsLoadError(runsRes.error.code);

  const levels = new Map((levelsRes.data ?? []).map((l) => [l.id, l]));
  const renewingLevelIds = (levelsRes.data ?? []).filter((l) => l.period !== "lifetime").map((l) => l.id);
  const [grace, changes] = await Promise.all([
    getGraceMembers(orgId, today, graceDays, levels),
    getRecentStatusChanges(orgId),
  ]);
  const base = { today, graceDays, grace, changes, runs: runsRes.data ?? [] };
  if (renewingLevelIds.length === 0) return { ...base, due: [] };

  const membersRes = await supabase
    .from("members")
    .select("id, member_no, full_name, level_id, expires_on")
    .eq("org_id", orgId)
    .eq("status", "active")
    .in("level_id", renewingLevelIds)
    .gte("expires_on", today)
    .lte("expires_on", until)
    .order("expires_on")
    .order("full_name")
    .limit(RENEWALS_LIST_LIMIT);
  if (membersRes.error) throw new RenewalsLoadError(membersRes.error.code);
  const members = (membersRes.data ?? []).filter((m) => m.expires_on);
  if (members.length === 0) return { ...base, due: [] };

  const ids = members.map((m) => m.id);
  const [invoicesRes, remindersRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("member_id, invoice_no, amount_centavos, status, period_start, created_at")
      .eq("org_id", orgId)
      .in("member_id", ids)
      .gt("period_start", today)
      .order("created_at", { ascending: false }),
    supabase
      .from("renewal_reminders")
      .select("member_id, expires_on, milestone")
      .eq("org_id", orgId)
      .in("member_id", ids),
  ]);
  if (invoicesRes.error) throw new RenewalsLoadError(invoicesRes.error.code);
  if (remindersRes.error) throw new RenewalsLoadError(remindersRes.error.code);

  const invoices = invoicesRes.data ?? [];
  const reminders = remindersRes.data ?? [];

  const due = members.map((m): RenewalRow => {
    const expiresOn = (m.expires_on as string).slice(0, 10);
    const invoice = findRenewalInvoice(invoices, m.id, renewalPeriodStart(expiresOn));
    const sent = reminders
      .filter((r) => r.member_id === m.id && r.expires_on.slice(0, 10) === expiresOn)
      .map((r) => r.milestone);
    const open = !invoice || invoice.status === "open";
    return {
      memberId: m.id,
      memberNo: m.member_no,
      fullName: m.full_name,
      levelName: levels.get(m.level_id)?.name ?? "—",
      expiresOn,
      daysLeft: daysUntil(today, expiresOn),
      invoice: invoice
        ? { invoiceNo: invoice.invoice_no, amountCentavos: invoice.amount_centavos, status: invoice.status }
        : null,
      remindersSent: sent,
      next: open ? nextReminder(today, expiresOn, sent) : null,
    };
  });

  return { ...base, due };
}

type LevelInfo = { id: string; name: string; period: string };

/** Members in grace (MEM-07-2), soonest to lapse first, with their open renewal invoice. */
async function getGraceMembers(
  orgId: string,
  today: IsoDate,
  graceDays: number,
  levels: Map<string, LevelInfo>,
): Promise<GraceRow[]> {
  const supabase = await createClient();
  const membersRes = await supabase
    .from("members")
    .select("id, member_no, full_name, level_id, expires_on")
    .eq("org_id", orgId)
    .eq("status", "grace")
    .order("expires_on")
    .order("full_name")
    .limit(RENEWALS_LIST_LIMIT);
  if (membersRes.error) throw new RenewalsLoadError(membersRes.error.code);
  const members = (membersRes.data ?? []).filter((m): m is typeof m & { expires_on: string } => !!m.expires_on);
  if (members.length === 0) return [];

  const invoicesRes = await supabase
    .from("invoices")
    .select("member_id, invoice_no, amount_centavos, status, period_start, created_at")
    .eq("org_id", orgId)
    .in(
      "member_id",
      members.map((m) => m.id),
    )
    .order("created_at", { ascending: false });
  if (invoicesRes.error) throw new RenewalsLoadError(invoicesRes.error.code);
  const invoices = invoicesRes.data ?? [];

  return members.map((m): GraceRow => {
    const expiresOn = m.expires_on.slice(0, 10);
    const invoice = findRenewalInvoice(invoices, m.id, renewalPeriodStart(expiresOn));
    return {
      memberId: m.id,
      memberNo: m.member_no,
      fullName: m.full_name,
      levelName: levels.get(m.level_id)?.name ?? "—",
      expiresOn,
      graceEndsOn: graceEndsOn(expiresOn, graceDays),
      graceDaysLeft: graceDaysLeft(today, expiresOn, graceDays),
      invoice: invoice
        ? { invoiceNo: invoice.invoice_no, amountCentavos: invoice.amount_centavos, status: invoice.status }
        : null,
    };
  });
}

/**
 * The latest grace, lapse and reinstatement changes from member_status_history (MEM-07-2): moves
 * into grace or lapsed, and grace / lapsed members made active again by a payment.
 */
async function getRecentStatusChanges(orgId: string): Promise<StatusChangeRow[]> {
  const supabase = await createClient();
  const historyRes = await supabase
    .from("member_status_history")
    .select("id, member_id, from_status, to_status, reason, changed_at")
    .eq("org_id", orgId)
    .not("from_status", "is", null)
    .or("to_status.in.(grace,lapsed),from_status.in.(grace,lapsed)")
    .order("changed_at", { ascending: false })
    .order("id")
    .limit(STATUS_CHANGES_LIMIT);
  if (historyRes.error) throw new RenewalsLoadError(historyRes.error.code);
  const history = historyRes.data ?? [];
  if (history.length === 0) return [];

  const membersRes = await supabase
    .from("members")
    .select("id, member_no, full_name")
    .eq("org_id", orgId)
    .in("id", [...new Set(history.map((h) => h.member_id))]);
  if (membersRes.error) throw new RenewalsLoadError(membersRes.error.code);
  const members = new Map((membersRes.data ?? []).map((m) => [m.id, m]));

  return history.map((h) => ({
    id: h.id,
    memberId: h.member_id,
    fullName: members.get(h.member_id)?.full_name ?? "Member",
    memberNo: members.get(h.member_id)?.member_no ?? null,
    fromStatus: h.from_status,
    toStatus: h.to_status,
    reason: h.reason,
    changedAt: h.changed_at,
  }));
}

/** MEM-07-4: how many recent reminder emails the Renewals page previews. */
export const REMINDER_EMAILS_LIMIT = 10;

/** MEM-07-4: one queued renewal reminder from the outbox, as the member would read it. */
export type ReminderEmailRow = {
  id: string;
  toEmail: string;
  status: string;
  createdAt: string;
  subject: string;
  text: string;
};

/**
 * The org's latest `renewal.reminder` outbox rows with their readable subject and text (amount in
 * ₱ with 2 decimals, dates as "31 Dec 2026"). The outbox is readable by owners, admins and
 * platform admins only (RLS); callers show this section to them only.
 */
export async function getRenewalReminderEmails(orgId: string): Promise<ReminderEmailRow[]> {
  const supabase = await createClient();
  const res = await supabase
    .from("outbox")
    .select("id, to_email, status, created_at, payload")
    .eq("org_id", orgId)
    .eq("template", RENEWAL_REMINDER_TEMPLATE)
    .order("created_at", { ascending: false })
    .limit(REMINDER_EMAILS_LIMIT);
  if (res.error) throw new RenewalsLoadError(res.error.code);
  return (res.data ?? []).flatMap((row) => {
    const email = renewalReminderEmail(row.payload);
    return email
      ? [{ id: row.id, toEmail: row.to_email, status: row.status, createdAt: row.created_at, ...email }]
      : [];
  });
}
