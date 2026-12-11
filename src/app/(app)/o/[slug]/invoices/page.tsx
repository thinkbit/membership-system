import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { CircleCheck, Download, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { addDays, manilaToday } from "@/lib/domain/dashboard";
import { canIssueInvoices, canViewOrgInvoices, INVOICE_STATUS_LABELS, type InvoiceStatus } from "@/lib/domain/invoices";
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

const STATUS_VARIANTS: Record<InvoiceStatus, "default" | "secondary" | "outline" | "destructive"> = {
  open: "default",
  paid: "secondary",
  waived: "outline",
  void: "outline",
};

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
          Issue dues invoices to members. Numbers run in sequence for {org.name}. Members see their open invoices under
          Dues &amp; invoices and send a GCash or bank-transfer proof with the reference number.
        </p>
      </div>

      {justWaived?.status === "waived" && (
        <p role="status" className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          Invoice {justWaived.invoiceNo} for {justWaived.memberName} was waived.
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
            <ul className="divide-y rounded-xl border bg-card">
              {invoices.map((invoice) => (
                <InvoiceItem key={invoice.id} invoice={invoice} slug={org.slug} canWaive={canWaive} />
              ))}
            </ul>
            {invoices.length >= ORG_INVOICES_LIMIT && (
              <p className="text-sm text-muted-foreground">Showing the newest {ORG_INVOICES_LIMIT} invoices.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function InvoiceItem({ invoice, slug, canWaive }: { invoice: OrgInvoiceRow; slug: string; canWaive: boolean }) {
  const linkClass =
    "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium">
            {invoice.invoiceNo}{" "}
            <span className="font-normal text-muted-foreground">·</span>{" "}
            <Link href={`/o/${slug}/members/${invoice.memberId}`} className={`${linkClass} break-words`}>
              {invoice.memberName}
            </Link>
            {invoice.memberNo && <span className="font-normal text-muted-foreground"> ({invoice.memberNo})</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            Due {formatMemberDate(invoice.dueOn)} · Period {formatMemberDate(invoice.periodStart)}
            {invoice.periodEnd ? ` – ${formatMemberDate(invoice.periodEnd)}` : ""}
          </p>
          {invoice.status === "waived" && invoice.waivedReason && (
            <p className="text-xs break-words">
              <span className="font-medium">Waived:</span> {invoice.waivedReason}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <span className="font-semibold tabular-nums">{formatPhp(invoice.amountCentavos)}</span>
          <Badge variant={STATUS_VARIANTS[invoice.status]}>{INVOICE_STATUS_LABELS[invoice.status]}</Badge>
          {invoice.pendingPayments > 0 && (
            <Link href={`/o/${slug}/payments`} className={linkClass}>
              <Badge variant="secondary">Proof to review</Badge>
            </Link>
          )}
          {invoice.receipt && (
            <a href={`/o/${slug}/receipts/${invoice.receipt.id}`} className={`${linkClass} inline-flex items-center gap-1 text-sm font-medium`}>
              <Download aria-hidden="true" className="size-4" />
              {invoice.receipt.receiptNo}
              <span className="sr-only"> receipt for {invoice.invoiceNo} (PDF)</span>
            </a>
          )}
        </div>
      </div>
      {canWaive && invoice.status === "open" && invoice.pendingPayments === 0 && (
        <WaiveInvoiceForm slug={slug} invoiceId={invoice.id} invoiceNo={invoice.invoiceNo} />
      )}
    </li>
  );
}
