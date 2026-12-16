import {
  ageingRowsSchema,
  alignMemberFlow,
  manilaNoon,
  memberFlowRowsSchema,
  retentionRowsSchema,
  type AgeingRow,
  type MemberFlowMonth,
} from "@/lib/domain/reports";
import type { IsoDate } from "@/lib/domain/dashboard";
import { createClient } from "@/lib/supabase/server";

/**
 * Loaders for the MEM-10-2 dashboard reports. Each widget loads on its own (so one failure does
 * not hide the others) through a database function that runs under the caller's RLS and refuses
 * anyone but the org's officers and platform admins. No member, history or invoice rows reach the
 * server or the browser: only the 12 monthly counts, two retention counts and three ageing totals.
 *
 * `orgId` always comes from the server (the org loaded by slug, after the role check), never from
 * the request. `asOf` is a Manila date already checked by parseReportDate(); null means today.
 */

export type ReportResult<T> = { data: T; error: null } | { data: null; error: string };

const LOAD_ERROR = "This report could not be loaded. Refresh the page to try again.";

function failed<T>(report: string, error: { code?: string; message?: string } | null): ReportResult<T> {
  // Log the SQLSTATE and message for operators; the screen shows a plain sentence only.
  console.error(`${report} failed`, { code: error?.code, message: error?.message });
  return { data: null, error: LOAD_ERROR };
}

/** Arguments of a report function: the org, and the report date only when one was chosen. */
function reportArgs(orgId: string, asOf: IsoDate | null): { org: string; as_of?: string } {
  return asOf ? { org: orgId, as_of: asOf } : { org: orgId };
}

export async function getMemberFlow(
  orgId: string,
  { asOf = null, now = new Date() }: { asOf?: IsoDate | null; now?: Date } = {},
): Promise<ReportResult<MemberFlowMonth[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dashboard_member_flow", reportArgs(orgId, asOf));
  if (error) return failed("dashboard_member_flow", error);
  const parsed = memberFlowRowsSchema.safeParse(data);
  if (!parsed.success) return failed("dashboard_member_flow", { message: "unexpected result shape" });
  return { data: alignMemberFlow(parsed.data, asOf ? manilaNoon(asOf) : now), error: null };
}

export type Retention = { from: string; to: string; due: number; renewed: number };

export async function getRetention(orgId: string, asOf: IsoDate | null = null): Promise<ReportResult<Retention>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dashboard_retention", reportArgs(orgId, asOf));
  if (error) return failed("dashboard_retention", error);
  const parsed = retentionRowsSchema.safeParse(data);
  if (!parsed.success) return failed("dashboard_retention", { message: "unexpected result shape" });
  return { data: parsed.data, error: null };
}

export async function getDuesAgeing(orgId: string, asOf: IsoDate | null = null): Promise<ReportResult<AgeingRow[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dashboard_dues_ageing", reportArgs(orgId, asOf));
  if (error) return failed("dashboard_dues_ageing", error);
  const parsed = ageingRowsSchema.safeParse(data);
  if (!parsed.success) return failed("dashboard_dues_ageing", { message: "unexpected result shape" });
  return { data: parsed.data, error: null };
}
