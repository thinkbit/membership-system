import {
  buildStatusCounts,
  centavosResultSchema,
  manilaMonthPeriod,
  manilaYearPeriod,
  renewalWindow,
  type Period,
  type StatusCount,
} from "@/lib/domain/dashboard";
import { MEMBER_STATUSES } from "@/lib/domain/member-status";
import { createClient } from "@/lib/supabase/server";

export type DashboardKpis = {
  byStatus: StatusCount[];
  totalMembers: number;
  renewalsDue: number;
  renewalWindow: { from: string; to: string };
  duesThisMonth: number | null;
  duesThisYear: number | null;
  monthPeriod: Period;
  yearPeriod: Period;
  /** Set when some numbers could not be loaded; those numbers are null or 0. */
  error: string | null;
};

/**
 * KPIs for one org as of `now`. Every query is scoped to `orgId` and runs under the caller's RLS:
 * member counts use the same rows as the members table, and the dues sum is computed by
 * membership.dues_collected_centavos(), which also refuses anyone but finance officers.
 */
export async function getDashboardKpis(orgId: string, now: Date = new Date()): Promise<DashboardKpis> {
  const supabase = await createClient();
  const window = renewalWindow(now);
  const monthPeriod = manilaMonthPeriod(now);
  const yearPeriod = manilaYearPeriod(now);

  const countMembers = () => supabase.from("members").select("id", { count: "exact", head: true }).eq("org_id", orgId);

  const [statusResults, renewals, duesMonth, duesYear] = await Promise.all([
    Promise.all(MEMBER_STATUSES.map((status) => countMembers().eq("status", status))),
    countMembers().eq("status", "active").gte("expires_on", window.from).lte("expires_on", window.to),
    supabase.rpc("dues_collected_centavos", {
      org: orgId,
      period_start: monthPeriod.start,
      period_end: monthPeriod.end,
    }),
    supabase.rpc("dues_collected_centavos", { org: orgId, period_start: yearPeriod.start, period_end: yearPeriod.end }),
  ]);

  const failures = [...statusResults, renewals, duesMonth, duesYear].filter((r) => r.error);
  for (const f of failures) console.error("getDashboardKpis query failed", { code: f.error?.code, message: f.error?.message });

  const { byStatus, total } = buildStatusCounts(
    Object.fromEntries(MEMBER_STATUSES.map((status, i) => [status, statusResults[i].count])),
  );

  const parseDues = (r: { data: unknown; error: unknown }) => {
    if (r.error) return null;
    const parsed = centavosResultSchema.safeParse(r.data);
    return parsed.success ? parsed.data : null;
  };
  const duesThisMonth = parseDues(duesMonth);
  const duesThisYear = parseDues(duesYear);

  return {
    byStatus,
    totalMembers: total,
    renewalsDue: renewals.count ?? 0,
    renewalWindow: window,
    duesThisMonth,
    duesThisYear,
    monthPeriod,
    yearPeriod,
    error:
      failures.length > 0 || duesThisMonth === null || duesThisYear === null
        ? "Some numbers could not be loaded. Refresh to try again."
        : null,
  };
}
