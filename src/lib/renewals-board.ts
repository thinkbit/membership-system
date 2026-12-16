import { addDays, manilaMonthPeriod, manilaToday, type IsoDate } from "@/lib/domain/dashboard";
import { RENEWAL_LOOKAHEAD_DAYS } from "@/lib/domain/renewals";
import {
  buildBoardLists,
  openAmountCentavos,
  type BoardCandidate,
  type BoardLists,
  type BoardRow,
} from "@/lib/domain/renewals-board";
import { createClient } from "@/lib/supabase/server";

/** Thrown when the board cannot be read. The page shows its error notice. */
export class RenewalsBoardLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load the renewals board.");
    this.name = "RenewalsBoardLoadError";
  }
}

export type RenewalsBoard = { today: IsoDate; lists: BoardLists };

/** Most members one list query returns (a 30-day window or one month of lapses rarely holds more). */
export const BOARD_QUERY_LIMIT = 1000;

/**
 * The renewals board (MEM-07-5) of one org as of `now` in Manila: members due in the next 30 days,
 * in grace, and lapsed this month, each with level, expiry date and open amount (open invoices
 * minus confirmed payments). Every query filters by `orgId` and runs under the caller's RLS
 * (officers and platform admins). The list rules are boardSegment(); the database queues board
 * reminders with the same rules.
 */
export async function getRenewalsBoard(orgId: string, now: Date): Promise<RenewalsBoard> {
  const supabase = await createClient();
  const today = manilaToday(now);
  const until = addDays(today, RENEWAL_LOOKAHEAD_DAYS);
  const month = manilaMonthPeriod(now);

  const [levelsRes, currentRes, lapsesRes] = await Promise.all([
    supabase.from("membership_levels").select("id, name, period").eq("org_id", orgId),
    supabase
      .from("members")
      .select("id, member_no, full_name, level_id, status, expires_on")
      .eq("org_id", orgId)
      .or(`status.eq.grace,and(status.eq.active,expires_on.gte.${today},expires_on.lte.${until})`)
      .order("expires_on")
      .limit(BOARD_QUERY_LIMIT),
    supabase
      .from("member_status_history")
      .select("member_id, changed_at")
      .eq("org_id", orgId)
      .eq("to_status", "lapsed")
      .gte("changed_at", month.start)
      .limit(BOARD_QUERY_LIMIT),
  ]);
  if (levelsRes.error) throw new RenewalsBoardLoadError(levelsRes.error.code);
  if (currentRes.error) throw new RenewalsBoardLoadError(currentRes.error.code);
  if (lapsesRes.error) throw new RenewalsBoardLoadError(lapsesRes.error.code);

  // Latest lapse this month per member.
  const lapsedAt = new Map<string, string>();
  for (const h of lapsesRes.data ?? []) {
    const prev = lapsedAt.get(h.member_id);
    if (!prev || new Date(h.changed_at) > new Date(prev)) lapsedAt.set(h.member_id, h.changed_at);
  }

  let lapsed: NonNullable<typeof currentRes.data> = [];
  if (lapsedAt.size > 0) {
    const lapsedRes = await supabase
      .from("members")
      .select("id, member_no, full_name, level_id, status, expires_on")
      .eq("org_id", orgId)
      .eq("status", "lapsed")
      .in("id", [...lapsedAt.keys()])
      .limit(BOARD_QUERY_LIMIT);
    if (lapsedRes.error) throw new RenewalsBoardLoadError(lapsedRes.error.code);
    lapsed = lapsedRes.data ?? [];
  }

  const members = [...(currentRes.data ?? []), ...lapsed];
  const empty: BoardLists = { due: [], grace: [], lapsed: [] };
  if (members.length === 0) return { today, lists: empty };

  const invoicesRes = await supabase
    .from("invoices")
    .select("id, member_id, amount_centavos, status")
    .eq("org_id", orgId)
    .eq("status", "open")
    .in(
      "member_id",
      members.map((m) => m.id),
    );
  if (invoicesRes.error) throw new RenewalsBoardLoadError(invoicesRes.error.code);
  const invoices = invoicesRes.data ?? [];

  const paymentsByInvoice = new Map<string, { status: string; amountCentavos: number }[]>();
  if (invoices.length > 0) {
    const paymentsRes = await supabase
      .from("payments")
      .select("invoice_id, amount_centavos, status")
      .eq("org_id", orgId)
      .eq("status", "confirmed")
      .in(
        "invoice_id",
        invoices.map((i) => i.id),
      );
    if (paymentsRes.error) throw new RenewalsBoardLoadError(paymentsRes.error.code);
    for (const p of paymentsRes.data ?? []) {
      const list = paymentsByInvoice.get(p.invoice_id) ?? [];
      list.push({ status: p.status, amountCentavos: p.amount_centavos });
      paymentsByInvoice.set(p.invoice_id, list);
    }
  }

  const levels = new Map((levelsRes.data ?? []).map((l) => [l.id, l]));
  const rows = members.map((m): BoardRow & { candidate: BoardCandidate } => {
    const level = levels.get(m.level_id);
    const own = invoices
      .filter((i) => i.member_id === m.id)
      .map((i) => ({ status: i.status, amountCentavos: i.amount_centavos, payments: paymentsByInvoice.get(i.id) ?? [] }));
    return {
      memberId: m.id,
      memberNo: m.member_no,
      fullName: m.full_name,
      levelName: level?.name ?? "—",
      expiresOn: m.expires_on ? m.expires_on.slice(0, 10) : null,
      openAmountCentavos: openAmountCentavos(own),
      candidate: {
        status: m.status,
        expires_on: m.expires_on,
        levelPeriod: level?.period ?? "year",
        lapsedAt: lapsedAt.get(m.id) ?? null,
      },
    };
  });

  return { today, lists: buildBoardLists(rows, today) };
}
