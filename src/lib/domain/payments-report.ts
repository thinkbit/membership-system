import { z } from "zod";

import type { IsoDate } from "./dashboard";
import { INVOICE_STATUS_LABELS, type InvoiceStatus } from "./invoices";
import { formatPhp } from "./money";

/**
 * Payments report (MEM-06-5): the invoices of a chosen period (by period start, or due date when
 * an invoice has no period) split into collected, outstanding and waived. Rows come from
 * membership.payments_report() (supabase/migrations/20261211021532_dues_payments_stretch.sql);
 * the screen and the CSV export both use the totals worked out here, so they always agree.
 *
 * Per invoice (amounts in centavos):
 *  - paid:   collected = the invoice amount
 *  - open:   collected = confirmed payments so far, outstanding = the rest
 *  - waived: collected = confirmed payments before the waiver, waived = the rest
 *  - void:   nothing (cancelled invoices do not count)
 * So collected + outstanding + waived = the invoice amount for every invoice that is not void.
 */

export type ReportInvoice = {
  invoiceId: string;
  invoiceNo: string;
  memberName: string;
  memberNo: string | null;
  status: InvoiceStatus;
  amountCentavos: number;
  paidCentavos: number;
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  dueOn: IsoDate;
};

export type ReportAmounts = { collectedCentavos: number; outstandingCentavos: number; waivedCentavos: number };
export type ReportRow = ReportInvoice & ReportAmounts;

export type ReportTotals = ReportAmounts & {
  /** Invoiced amount of the invoices that count (not cancelled). */
  invoicedCentavos: number;
  invoiceCount: number;
  cancelledCount: number;
};

/** Collected / outstanding / waived for one invoice (rules above). */
export function paymentsReportAmounts(invoice: Pick<ReportInvoice, "status" | "amountCentavos" | "paidCentavos">): ReportAmounts {
  const amount = invoice.amountCentavos;
  const paid = Math.min(Math.max(invoice.paidCentavos, 0), amount);
  switch (invoice.status) {
    case "paid":
      return { collectedCentavos: amount, outstandingCentavos: 0, waivedCentavos: 0 };
    case "open":
      return { collectedCentavos: paid, outstandingCentavos: amount - paid, waivedCentavos: 0 };
    case "waived":
      return { collectedCentavos: paid, outstandingCentavos: 0, waivedCentavos: amount - paid };
    default:
      return { collectedCentavos: 0, outstandingCentavos: 0, waivedCentavos: 0 };
  }
}

export function paymentsReportRows(invoices: readonly ReportInvoice[]): ReportRow[] {
  return invoices.map((invoice) => ({ ...invoice, ...paymentsReportAmounts(invoice) }));
}

export function paymentsReportTotals(rows: readonly ReportRow[]): ReportTotals {
  const totals: ReportTotals = {
    collectedCentavos: 0,
    outstandingCentavos: 0,
    waivedCentavos: 0,
    invoicedCentavos: 0,
    invoiceCount: rows.length,
    cancelledCount: 0,
  };
  for (const row of rows) {
    totals.collectedCentavos += row.collectedCentavos;
    totals.outstandingCentavos += row.outstandingCentavos;
    totals.waivedCentavos += row.waivedCentavos;
    if (row.status === "void") totals.cancelledCount += 1;
    else totals.invoicedCentavos += row.amountCentavos;
  }
  return totals;
}

// ---------------------------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------------------------

/** Longest period the report covers (the database allows the same). */
export const REPORT_MAX_DAYS = 1830;

export type ReportPeriod = { from: IsoDate; to: IsoDate };

/** The default period: the current calendar year (Manila). */
export function defaultReportPeriod(today: IsoDate): ReportPeriod {
  const year = today.slice(0, 4);
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const isoDate = z.iso.date({ error: "Enter a valid date." });

export const reportPeriodSchema = z
  .object({ from: isoDate, to: isoDate })
  .superRefine((value, ctx) => {
    if (value.to < value.from) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "The end date cannot be before the start date." });
    } else if (daysBetween(value.from, value.to) > REPORT_MAX_DAYS) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "Choose a period of at most 5 years." });
    }
  });

export type ReportPeriodErrors = Partial<Record<"from" | "to", string>>;

/**
 * The period from the query string. Missing values use the default (this year); invalid ones are
 * reported per field and the default is used for the totals.
 */
export function parseReportPeriod(
  query: { from?: string | string[]; to?: string | string[] },
  today: IsoDate,
): { period: ReportPeriod; values: Record<"from" | "to", string>; errors: ReportPeriodErrors } {
  const fallback = defaultReportPeriod(today);
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || "";
  const values = { from: first(query.from) || fallback.from, to: first(query.to) || fallback.to };
  const parsed = reportPeriodSchema.safeParse(values);
  if (parsed.success) return { period: parsed.data, values, errors: {} };
  const errors: ReportPeriodErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as "from" | "to" | undefined;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return { period: fallback, values, errors };
}

// ---------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------

/** Pesos with 2 decimals and no sign or grouping, for spreadsheets: 123450 -> "1234.50". */
export function csvPesos(centavos: number): string {
  const sign = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * One CSV cell: quoted when needed, and text that a spreadsheet would run as a formula
 * (starting with =, +, -, @, tab or carriage return) is prefixed with an apostrophe.
 */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const PAYMENTS_REPORT_CSV_HEADER = [
  "Invoice",
  "Member",
  "Member no.",
  "Period start",
  "Period end",
  "Due date",
  "Status",
  "Invoice amount (PHP)",
  "Collected (PHP)",
  "Outstanding (PHP)",
  "Waived (PHP)",
] as const;

/**
 * The report as CSV: a header, one row per invoice (cancelled ones with zero amounts) and a final
 * "Total" row with the same totals as the screen. Amounts in pesos with 2 decimals. CRLF line
 * ends (RFC 4180) and a BOM so Excel reads UTF-8 names (ñ, é) correctly.
 */
export function paymentsReportCsv(rows: readonly ReportRow[], totals: ReportTotals = paymentsReportTotals(rows)): string {
  const lines = [PAYMENTS_REPORT_CSV_HEADER.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.invoiceNo,
        row.memberName,
        row.memberNo ?? "",
        row.periodStart ?? "",
        row.periodEnd ?? "",
        row.dueOn,
        INVOICE_STATUS_LABELS[row.status],
        csvPesos(row.amountCentavos),
        csvPesos(row.collectedCentavos),
        csvPesos(row.outstandingCentavos),
        csvPesos(row.waivedCentavos),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  lines.push(
    [
      "Total",
      `${totals.invoiceCount} invoices`,
      "",
      "",
      "",
      "",
      "",
      csvPesos(totals.invoicedCentavos),
      csvPesos(totals.collectedCentavos),
      csvPesos(totals.outstandingCentavos),
      csvPesos(totals.waivedCentavos),
    ]
      .map(csvCell)
      .join(","),
  );
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** File name for the export: payments-report-<slug>-<from>-to-<to>.csv (safe characters only). */
export function paymentsReportFileName(slug: string, period: ReportPeriod): string {
  const safe = slug.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "org";
  return `payments-report-${safe}-${period.from}-to-${period.to}.csv`;
}

/** "₱1,234.50 collected, ₱500.00 outstanding, ₱0.00 waived" (for summaries and screen readers). */
export function describeTotals(totals: ReportTotals): string {
  return `${formatPhp(totals.collectedCentavos)} collected, ${formatPhp(totals.outstandingCentavos)} outstanding, ${formatPhp(totals.waivedCentavos)} waived`;
}
