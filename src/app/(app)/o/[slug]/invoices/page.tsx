import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { CircleCheck, Clock, Download, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Amount } from "@/components/dues/amount";
import { InvoiceStatusBadge } from "@/components/dues/status-badge";
import { addDays, manilaToday } from "@/lib/domain/dashboard";
import { canIssueInvoices, canViewOrgInvoices } from "@/lib/domain/invoices";
import { formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
import { canReviewPayments } from "@/lib/domain/payments";
import { getBillableMembers, getOrgInvoices, ORG_INVOICES_LIMIT, type OrgInvoiceRow } from "@/lib/invoices";
import { getOrganizationBySlug } from "@/lib/orgs";

import { IssueInvoiceForm } from "./issue-invoice-form";
import { WaiveInvoiceForm } from "./waive-invoice-form";

export const metadata: Metadata = { title: "Invoices" };

/** Days until an invoice issued today is due (the officer can change it). */
const DEFAULT_DUE_DAYS = 14;


/**
 * Invoices (MEM-06-1): owners, admins and treasurers issue an invoice to a member (numbered from
 * the org's invoice counter, one open/paid invoice per member per period) and see the newest
 * invoices with any proof waiting for review. MEM-06-2: an open invoice without a pending proof
 * can be waived with a reason (shown on the invoice); a paid invoice links to its receipt PDF and
 * a pending proof links to the Payments queue. Platform admins read only; members get 403.
 * loading.tsx and error.tsx cover the other states.
 */
export default async function OrgInvoicesPage({ params, searchParams }: PageProps<"/o/[slug]/invoices">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewOrgInvoices(org.access)) forbidden();

  const canIssue = canIssueInvoices(org.access);
  const canWaive = canReviewPayments(org.access);
  const today = manilaToday(new Date());
  const [invoices, members] = await Promise.all([
    getOrgInvoices(org.id),
    canIssue ? getBillableMembers(org.id) : Promise.resolve([]),
  ]);

  const justWaived = typeof query.waived === "string" ? invoices.find((i) => i.id === query.waived) : undefined;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Invoices</h1>
        <p className="text-sm text-muted-foreground">
          Issue dues invoices to members. Numbers run in sequence for {org.name}. Members see their unpaid invoices under
          Dues &amp; invoices and send a GCash or bank-transfer proof with the reference number.
        </p>
      </div>

      {justWaived?.status === "waived" && (
        <p role="status" className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          Invoice {justWaived.invoiceNo} for {justWaived.memberName} was waived. The period counts as covered.
        </p>
      )}

      {canIssue && (
        <section aria-labelledby="issue-heading" className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
          <h2 id="issue-heading" className="text-lg font-semibold">
            Issue an invoice
          </h2>
          <IssueInvoiceForm
            slug={org.slug}
            members={members}
            defaults={{ due_on: addDays(today, DEFAULT_DUE_DAYS), period_start: today }}
          />
        </section>
      )}

      <section aria-labelledby="list-heading" className="space-y-3">
        <h2 id="list-heading" className="text-lg font-semibold">
          Recent invoices
        </h2>
        {invoices.length === 0 ? (
          <EmptyState
            icon={Receipt}
            headingLevel="h3"
            title="No invoices yet"
            description={canIssue ? "Issue the first invoice with the form above." : "This organization has no invoices yet."}
          />
        ) : (
          <>
            <InvoiceList invoices={invoices} slug={org.slug} canWaive={canWaive} />
            {invoices.length >= ORG_INVOICES_LIMIT && (
              <p className="text-sm text-muted-foreground">Showing the newest {ORG_INVOICES_LIMIT} invoices.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

const linkClass =
  "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

function formatPeriod(invoice: OrgInvoiceRow): string {
  return `${formatMemberDate(invoice.periodStart)}${invoice.periodEnd ? ` – ${formatMemberDate(invoice.periodEnd)}` : ""}`;
}

/**
 * Recent invoices (MEM-06-4): a table from the md breakpoint (amounts right-aligned), and one card
 * per invoice on phones so nothing scrolls sideways at 375 px. Only one of the two is displayed.
 */
function InvoiceList({ invoices, slug, canWaive }: { invoices: OrgInvoiceRow[]; slug: string; canWaive: boolean }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden">
        {invoices.map((invoice) => (
          <li key={invoice.id} className="space-y-2 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{invoice.invoiceNo}</p>
                <p className="break-words">
                  <MemberLink invoice={invoice} slug={slug} />
                </p>
              </div>
              <div className="text-right">
                <Amount centavos={invoice.amountCentavos} className="font-semibold" />
                <PaidAndBalance invoice={invoice} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Due {formatMemberDate(invoice.dueOn)} · Period {formatPeriod(invoice)}
            </p>
            <WaivedReason invoice={invoice} />
            <div className="flex flex-wrap items-center gap-2">
              <InvoiceStatusBadge status={invoice.status} />
              <InvoiceActions invoice={invoice} slug={slug} canWaive={canWaive} />
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Recent invoices, newest first</caption>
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
                Due
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Amount
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {invoices.map((invoice) => (
              <tr key={invoice.id} className="align-top">
                <th scope="row" className="px-4 py-3 text-left font-medium whitespace-nowrap">
                  {invoice.invoiceNo}
                </th>
                <td className="px-4 py-3 break-words">
                  <MemberLink invoice={invoice} slug={slug} />
                  <WaivedReason invoice={invoice} />
                </td>
                <td className="px-4 py-3 text-muted-foreground">{formatPeriod(invoice)}</td>
                <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{formatMemberDate(invoice.dueOn)}</td>
                <td className="px-4 py-3 text-right">
                  <Amount centavos={invoice.amountCentavos} className="font-semibold" />
                  <PaidAndBalance invoice={invoice} />
                </td>
                <td className="px-4 py-3">
                  <InvoiceStatusBadge status={invoice.status} />
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <InvoiceActions invoice={invoice} slug={slug} canWaive={canWaive} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function MemberLink({ invoice, slug }: { invoice: OrgInvoiceRow; slug: string }) {
  return (
    <>
      <Link href={`/o/${slug}/members/${invoice.memberId}`} className={linkClass}>
        {invoice.memberName}
      </Link>
      {invoice.memberNo && <span className="text-muted-foreground"> ({invoice.memberNo})</span>}
    </>
  );
}

/**
 * MEM-06-5: an open invoice with confirmed partial payments shows the amount paid and the balance
 * (and a waived one what was paid before the waiver). Nothing for unpaid or fully paid invoices.
 */
function PaidAndBalance({ invoice }: { invoice: OrgInvoiceRow }) {
  if (invoice.paidCentavos <= 0 || invoice.status === "paid") return null;
  return (
    <dl className="mt-0.5 text-xs text-muted-foreground">
      <div className="flex justify-end gap-1">
        <dt>Paid</dt>
        <dd>
          <Amount centavos={invoice.paidCentavos} />
        </dd>
      </div>
      {invoice.status === "open" && (
        <div className="flex justify-end gap-1 font-medium text-foreground">
          <dt>Balance</dt>
          <dd>
            <Amount centavos={invoice.balanceCentavos} />
          </dd>
        </div>
      )}
    </dl>
  );
}

function WaivedReason({ invoice }: { invoice: OrgInvoiceRow }) {
  if (invoice.status !== "waived" || !invoice.waivedReason) return null;
  return (
    <p className="mt-0.5 text-xs break-words">
      <span className="font-medium">Waived:</span> {invoice.waivedReason}
    </p>
  );
}

function InvoiceActions({ invoice, slug, canWaive }: { invoice: OrgInvoiceRow; slug: string; canWaive: boolean }) {
  return (
    <>
      {invoice.pendingPayments > 0 && (
        <Link href={`/o/${slug}/payments`} className={`${linkClass} inline-flex min-h-11 items-center gap-1 text-sm font-medium md:min-h-0`}>
          <Clock aria-hidden="true" className="size-4" />
          Proof waiting for review<span className="sr-only"> for {invoice.invoiceNo}</span>
        </Link>
      )}
      {invoice.receipts.map((receipt) => (
        <a
          key={receipt.id}
          href={`/o/${slug}/receipts/${receipt.id}`}
          className={`${linkClass} inline-flex min-h-11 items-center gap-1 text-sm font-medium whitespace-nowrap md:min-h-0`}
        >
          <Download aria-hidden="true" className="size-4" />
          Receipt {receipt.receiptNo}
          <span className="sr-only"> for {invoice.invoiceNo} (PDF)</span>
        </a>
      ))}
      {canWaive && invoice.status === "open" && invoice.pendingPayments === 0 && (
        <WaiveInvoiceForm
          slug={slug}
          invoiceId={invoice.id}
          invoiceNo={invoice.invoiceNo}
          memberName={invoice.memberName}
          amountLabel={formatPhp(invoice.paidCentavos > 0 ? invoice.balanceCentavos : invoice.amountCentavos)}
        />
      )}
    </>
  );
}
