import { forbidden, notFound } from "next/navigation";
import type { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth/session";
import { manilaToday } from "@/lib/domain/dashboard";
import { canViewPayments } from "@/lib/domain/payments";
import { paymentsReportCsv, paymentsReportFileName, parseReportPeriod } from "@/lib/domain/payments-report";
import { getOrganizationBySlug } from "@/lib/orgs";
import { getPaymentsReport } from "@/lib/payments-report";

/**
 * Payments report CSV (MEM-06-5): the same rows and totals as /o/[slug]/payments/report for the
 * period in the query string, one row per invoice plus a "Total" row. Officers and platform
 * admins of the org from the slug (which also enforces officer 2FA); membership.payments_report()
 * checks the role again. An invalid period answers 400 instead of silently using another one.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/o/[slug]/payments/report/csv">) {
  const { slug } = await ctx.params;
  await requireUser();
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewPayments(org.access)) forbidden();

  const search = request.nextUrl.searchParams;
  const { period, errors } = parseReportPeriod(
    { from: search.get("from") ?? undefined, to: search.get("to") ?? undefined },
    manilaToday(new Date()),
  );
  if (Object.keys(errors).length > 0) {
    return new Response(Object.values(errors).join(" "), {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const report = await getPaymentsReport(org.id, period);
  return new Response(paymentsReportCsv(report.rows, report.totals), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${paymentsReportFileName(org.slug, period)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
