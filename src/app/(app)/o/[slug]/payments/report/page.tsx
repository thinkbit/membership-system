import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Download, FileSpreadsheet } from "lucide-react";

import { describedBy, FieldError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { EmptyState } from "@/components/empty-state";
import { Amount } from "@/components/dues/amount";
import { InvoiceStatusBadge } from "@/components/dues/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { manilaToday } from "@/lib/domain/dashboard";
import { formatMemberDate } from "@/lib/domain/member-list";
import { canViewPayments } from "@/lib/domain/payments";
import { parseReportPeriod, type ReportRow, type ReportTotals } from "@/lib/domain/payments-report";
import { getOrganizationBySlug } from "@/lib/orgs";
import { getPaymentsReport } from "@/lib/payments-report";

export const metadata: Metadata = { title: "Payments report" };

/** Rows listed on screen; the totals and the CSV always cover every invoice of the period. */
const REPORT_SCREEN_ROWS = 200;

const linkClass =
  "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

function formatPeriod(row: ReportRow): string {
  if (!row.periodStart) return `Due ${formatMemberDate(row.dueOn)}`;
  return `${formatMemberDate(row.periodStart)}${row.periodEnd ? ` – ${formatMemberDate(row.periodEnd)}` : ""}`;
}

/**
 * Payments report (MEM-06-5): for a chosen period (invoices whose period starts in it, or whose
 * due date is in it when they have no period), the collected, outstanding and waived totals in ₱
 * and one row per invoice, with a CSV export of the same rows and totals. Owners, admins,
 * treasurers and platform admins (read-only like every report); others get 403. The period is in
 * the query string (?from=YYYY-MM-DD&to=YYYY-MM-DD) and defaults to this calendar year (Manila).
 */
export default async function PaymentsReportPage({ params, searchParams }: PageProps<"/o/[slug]/payments/report">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewPayments(org.access)) forbidden();

  const today = manilaToday(new Date());
  const { period, values, errors } = parseReportPeriod({ from: query.from, to: query.to }, today);
  const hasErrors = Object.keys(errors).length > 0;
  const report = await getPaymentsReport(org.id, period);
  const periodLabel = `${formatMemberDate(period.from)} – ${formatMemberDate(period.to)}`;
  const csvHref = `/o/${org.slug}/payments/report/csv?${new URLSearchParams({ from: period.from, to: period.to })}`;
  const shown = report.rows.slice(0, REPORT_SCREEN_ROWS);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link href={`/o/${org.slug}/payments`} className={`${linkClass} inline-flex min-h-11 items-center gap-1 text-sm md:min-h-0`}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to payments
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Payments report</h1>
        <p className="text-sm text-muted-foreground">
          Dues collected, still outstanding and waived for the invoices of a period. An invoice belongs to the period
          its membership period starts in. Cancelled invoices are listed but not counted.
        </p>
      </div>

      <form method="get" className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:p-6" noValidate>
        <div className="space-y-2">
          <Label htmlFor="from">From</Label>
          <Input
            id="from"
            name="from"
            type="date"
            defaultValue={values.from}
            className="h-11 sm:h-9"
            aria-invalid={errors.from ? true : undefined}
            aria-describedby={describedBy("from", !!errors.from)}
          />
          <FieldError id="from" message={errors.from} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="to">To</Label>
          <Input
            id="to"
            name="to"
            type="date"
            defaultValue={values.to}
            className="h-11 sm:h-9"
            aria-invalid={errors.to ? true : undefined}
            aria-describedby={describedBy("to", !!errors.to)}
          />
          <FieldError id="to" message={errors.to} />
        </div>
        <Button type="submit" className="h-11 sm:h-9">
          Show report
        </Button>
      </form>

      <section aria-labelledby="totals-heading" className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="totals-heading" className="text-lg font-semibold">
            {periodLabel}
          </h2>
          <Button asChild variant="outline" className="h-11 sm:h-9">
            <a href={csvHref} download>
              <Download aria-hidden="true" />
              Download CSV
              <span className="sr-only"> of the payments report for {periodLabel}</span>
            </a>
          </Button>
        </div>
        {hasErrors && (
          <p className="text-sm text-muted-foreground">Showing this year until the dates above are fixed.</p>
        )}
        <Totals totals={report.totals} />
      </section>

      <section aria-labelledby="invoices-heading" className="space-y-3">
        <h2 id="invoices-heading" className="text-lg font-semibold">
          Invoices{report.rows.length > 0 && <span className="font-normal text-muted-foreground"> ({report.rows.length})</span>}
        </h2>
        {report.rows.length === 0 ? (
          <EmptyState
            icon={FileSpreadsheet}
            headingLevel="h3"
            title="No invoices in this period"
            description="Choose other dates, or issue invoices from the Invoices page."
            action={
              <Link href={`/o/${org.slug}/invoices`} className={`${linkClass} text-sm font-medium`}>
                Go to invoices
              </Link>
            }
          />
        ) : (
          <>
            <ReportList rows={shown} />
            {report.rows.length > shown.length && (
              <p className="text-sm text-muted-foreground">
                Showing the first {shown.length} of {report.rows.length} invoices. The totals and the CSV include all of
                them.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Totals({ totals }: { totals: ReportTotals }) {
  const items = [
    { label: "Collected", centavos: totals.collectedCentavos, hint: "Confirmed payments" },
    { label: "Outstanding", centavos: totals.outstandingCentavos, hint: "Still unpaid" },
    { label: "Waived", centavos: totals.waivedCentavos, hint: "Forgiven by an officer" },
  ];
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-3">
        {items.map((item) => (
          <div key={item.label} className="rounded-xl border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="mt-1 text-2xl font-semibold">
              <Amount centavos={item.centavos} />
            </dd>
            <dd className="text-xs text-muted-foreground">{item.hint}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        {totals.invoiceCount === 1 ? "1 invoice" : `${totals.invoiceCount} invoices`}, <Amount centavos={totals.invoicedCentavos} />{" "}
        invoiced
        {totals.cancelledCount > 0 ? ` (${totals.cancelledCount} cancelled, not counted)` : ""}.
      </p>
    </>
  );
}

/** One card per invoice on phones, a table from the md breakpoint (amounts right-aligned). */
function ReportList({ rows }: { rows: ReportRow[] }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden">
        {rows.map((row) => (
          <li key={row.invoiceId} className="space-y-2 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{row.invoiceNo}</p>
                <p className="break-words">
                  {row.memberName}
                  {row.memberNo && <span className="text-muted-foreground"> ({row.memberNo})</span>}
                </p>
              </div>
              <Amount centavos={row.amountCentavos} className="text-right font-semibold" />
            </div>
            <p className="text-xs text-muted-foreground">Period {formatPeriod(row)}</p>
            <dl className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-muted-foreground">Collected</dt>
                <dd>
                  <Amount centavos={row.collectedCentavos} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Outstanding</dt>
                <dd>
                  <Amount centavos={row.outstandingCentavos} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Waived</dt>
                <dd>
                  <Amount centavos={row.waivedCentavos} />
                </dd>
              </div>
            </dl>
            <InvoiceStatusBadge status={row.status} />
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Invoices of the period with collected, outstanding and waived amounts</caption>
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Invoice
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Member
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Period
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Amount
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Collected
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Outstanding
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Waived
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={row.invoiceId} className="align-top">
                <th scope="row" className="px-4 py-3 text-left font-medium whitespace-nowrap">
                  {row.invoiceNo}
                </th>
                <td className="px-4 py-3 break-words">
                  {row.memberName}
                  {row.memberNo && <span className="text-muted-foreground"> ({row.memberNo})</span>}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{formatPeriod(row)}</td>
                <td className="px-4 py-3">
                  <InvoiceStatusBadge status={row.status} />
                </td>
                <td className="px-4 py-3 text-right font-semibold">
                  <Amount centavos={row.amountCentavos} />
                </td>
                <td className="px-4 py-3 text-right">
                  <Amount centavos={row.collectedCentavos} />
                </td>
                <td className="px-4 py-3 text-right">
                  <Amount centavos={row.outstandingCentavos} />
                </td>
                <td className="px-4 py-3 text-right">
                  <Amount centavos={row.waivedCentavos} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
