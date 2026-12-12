import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Clock, Download, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { linkClass, TextLink } from "@/components/text-link";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Page>
      <PageHeader
        title="Invoices"
        description={`Issue dues invoices to members. Numbers run in sequence for ${org.name}. Members see their unpaid invoices under Dues & invoices and send a GCash or bank-transfer proof with the reference number.`}
      />

      {justWaived?.status === "waived" && (
        <Notice tone="success">
          Invoice {justWaived.invoiceNo} for {justWaived.memberName} was waived. The period counts as covered.
        </Notice>
      )}

      {canIssue && (
        <PageSection id="issue" title="Issue an invoice" className="rounded-xl border bg-card p-4 sm:p-6">
          <IssueInvoiceForm
            slug={org.slug}
            members={members}
            defaults={{ due_on: addDays(today, DEFAULT_DUE_DAYS), period_start: today }}
          />
        </PageSection>
      )}

      <PageSection id="list" title="Recent invoices">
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
      </PageSection>
    </Page>
  );
}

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

      <Table label="Recent invoices" containerClassName="hidden md:block">
        <TableCaption>Recent invoices, newest first</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead>Member</TableHead>
            <TableHead>Period</TableHead>
            <TableHead>Due</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invoices.map((invoice) => (
            <TableRow key={invoice.id} className="align-top">
              <TableHead scope="row" className="whitespace-nowrap">
                {invoice.invoiceNo}
              </TableHead>
              <TableCell className="break-words">
                <MemberLink invoice={invoice} slug={slug} />
                <WaivedReason invoice={invoice} />
              </TableCell>
              <TableCell className="text-muted-foreground">{formatPeriod(invoice)}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{formatMemberDate(invoice.dueOn)}</TableCell>
              <TableCell className="text-right">
                <Amount centavos={invoice.amountCentavos} className="font-semibold" />
                <PaidAndBalance invoice={invoice} />
              </TableCell>
              <TableCell>
                <InvoiceStatusBadge status={invoice.status} />
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <InvoiceActions invoice={invoice} slug={slug} canWaive={canWaive} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

function MemberLink({ invoice, slug }: { invoice: OrgInvoiceRow; slug: string }) {
  return (
    <>
      <TextLink href={`/o/${slug}/members/${invoice.memberId}`}>{invoice.memberName}</TextLink>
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
        <Link href={`/o/${slug}/payments`} className={linkClass("primary", "inline-flex min-h-11 items-center gap-1 text-sm md:min-h-0")}>
          <Clock aria-hidden="true" className="size-4" />
          Proof waiting for review<span className="sr-only"> for {invoice.invoiceNo}</span>
        </Link>
      )}
      {invoice.receipts.map((receipt) => (
        <a
          key={receipt.id}
          href={`/o/${slug}/receipts/${receipt.id}`}
          className={linkClass("primary", "inline-flex min-h-11 items-center gap-1 text-sm whitespace-nowrap md:min-h-0")}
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
