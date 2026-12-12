import type { InvoiceStatus } from "@/lib/domain/invoices";
import {
  paymentsReportRows,
  paymentsReportTotals,
  type ReportPeriod,
  type ReportRow,
  type ReportTotals,
} from "@/lib/domain/payments-report";
import { createClient } from "@/lib/supabase/server";

/**
 * Payments report data (MEM-06-5). membership.payments_report() checks that the caller is an
 * officer of the org (or a platform admin) and runs with RLS; rows are read in pages so a large
 * period is never cut off by the API's row limit. The screen and the CSV export both call this.
 */

export class PaymentsReportLoadError extends Error {
  constructor(code?: string) {
    super(`Could not load the payments report${code ? ` (${code})` : ""}.`);
    this.name = "PaymentsReportLoadError";
  }
}

/** Rows per request (Supabase answers at most 1000 by default). */
export const REPORT_PAGE_SIZE = 1000;
/** Safety stop: 50,000 invoices in one report. */
export const REPORT_MAX_PAGES = 50;

export type PaymentsReport = { period: ReportPeriod; rows: ReportRow[]; totals: ReportTotals };

const STATUSES: readonly InvoiceStatus[] = ["open", "paid", "waived", "void"];

export async function getPaymentsReport(orgId: string, period: ReportPeriod): Promise<PaymentsReport> {
  const supabase = await createClient();
  const rows: ReportRow[] = [];
  for (let page = 0; page < REPORT_MAX_PAGES; page++) {
    const { data, error } = await supabase
      .rpc("payments_report", { org: orgId, from_date: period.from, to_date: period.to })
      .range(page * REPORT_PAGE_SIZE, (page + 1) * REPORT_PAGE_SIZE - 1);
    if (error) throw new PaymentsReportLoadError(error.code);
    const batch = data ?? [];
    rows.push(
      ...paymentsReportRows(
        batch.map((r) => ({
          invoiceId: r.invoice_id,
          invoiceNo: r.invoice_no,
          memberName: r.member_name,
          memberNo: r.member_no,
          status: STATUSES.includes(r.status as InvoiceStatus) ? (r.status as InvoiceStatus) : "void",
          amountCentavos: r.amount_centavos,
          paidCentavos: Number(r.paid_centavos),
          periodStart: r.period_start,
          periodEnd: r.period_end,
          dueOn: r.due_on,
        })),
      ),
    );
    if (batch.length < REPORT_PAGE_SIZE) break;
  }
  return { period, rows, totals: paymentsReportTotals(rows) };
}
