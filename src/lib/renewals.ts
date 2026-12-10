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
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/types";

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
  "id" | "run_on" | "trigger" | "invoices_created" | "reminders_queued" | "failures" | "created_at"
>;

export type RenewalsOverview = { today: IsoDate; due: RenewalRow[]; runs: RenewalRun[] };

/** Most members a single overview lists (a 30-day window rarely holds more). */
export const RENEWALS_LIST_LIMIT = 500;

/**
 * Members the daily job handles on Manila day `today` (active, non-lifetime level, expiring today
 * .. today + 30), with their renewal invoice and the reminders already sent, plus the last runs.
 * Every query filters by `orgId` and runs under the caller's RLS (officers and platform admins).
 */
export async function getRenewalsOverview(orgId: string, today: IsoDate): Promise<RenewalsOverview> {
  const supabase = await createClient();
  const until = addDays(today, RENEWAL_LOOKAHEAD_DAYS);

  const [levelsRes, runsRes] = await Promise.all([
    supabase.from("membership_levels").select("id, name, period").eq("org_id", orgId),
    supabase
      .from("renewal_runs")
      .select("id, run_on, trigger, invoices_created, reminders_queued, failures, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  if (levelsRes.error) throw new RenewalsLoadError(levelsRes.error.code);
  if (runsRes.error) throw new RenewalsLoadError(runsRes.error.code);

  const levels = new Map((levelsRes.data ?? []).map((l) => [l.id, l]));
  const renewingLevelIds = (levelsRes.data ?? []).filter((l) => l.period !== "lifetime").map((l) => l.id);
  if (renewingLevelIds.length === 0) return { today, due: [], runs: runsRes.data ?? [] };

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
  if (members.length === 0) return { today, due: [], runs: runsRes.data ?? [] };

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

  return { today, due, runs: runsRes.data ?? [] };
}
