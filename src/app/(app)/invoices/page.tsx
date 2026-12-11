import type { Metadata } from "next";
import Link from "next/link";
import { Clock, Download, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { FormAlert } from "@/components/form-alert";
import { Amount } from "@/components/dues/amount";
import { InvoiceStatusBadge, PaymentStatusBadge } from "@/components/dues/status-badge";
import { Button } from "@/components/ui/button";
import { lastRejectedPayment, PAYMENT_METHOD_LABELS, pendingPayment } from "@/lib/domain/invoices";
import { formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
import { getMyOpenInvoiceGroups, type MyOpenInvoice } from "@/lib/invoices";
import { getMySettledInvoices, type MySettledInvoice } from "@/lib/payments";
import { requireUser } from "@/lib/auth/session";

import { PaymentProofForm } from "./payment-proof-form";

export const metadata: Metadata = { title: "Dues & invoices" };

function formatPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return "One-time";
  if (!end) return `From ${formatMemberDate(start)}`;
  return `${formatMemberDate(start)} – ${formatMemberDate(end)}`;
}

/**
 * Dues & invoices (MEM-06-1): the signed-in member's own open invoices, per organization, with
 * invoice number, amount in ₱ and due date. For each one the member sends a GCash or
 * bank-transfer proof with the reference number; it then shows "Waiting for review" and the invoice
 * stays open until an officer confirms it. MEM-06-2: a rejected proof shows the officer's reason
 * and the form again; "Paid and waived" lists settled invoices with the receipt PDF (paid) or the
 * waiver reason. loading.tsx and error.tsx cover the rest.
 */
export default async function InvoicesPage() {
  await requireUser();
  const [groups, settled] = await Promise.all([getMyOpenInvoiceGroups(), getMySettledInvoices()]);
  const withInvoices = groups.filter((g) => g.invoices.length > 0);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dues &amp; invoices</h1>
        <p className="text-sm text-muted-foreground">
          Pay by GCash or bank transfer using the details your club gave you, then send a screenshot and the reference
          number here. Your invoice stays unpaid until the treasurer confirms the payment.
        </p>
      </div>

      {withInvoices.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No unpaid invoices"
          description={
            groups.length === 0
              ? "No membership is linked to your account yet."
              : "You have nothing to pay right now. New dues will show up here."
          }
          action={
            settled.length === 0 ? (
              <Button asChild variant="outline">
                <Link href="/">Back to dashboard</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        withInvoices.map((group) => (
          <section key={group.memberId} aria-labelledby={`org-${group.memberId}`} className="space-y-3">
            <h2 id={`org-${group.memberId}`} className="text-lg font-semibold break-words">
              {group.orgName}
              {group.memberNo && <span className="font-normal text-muted-foreground"> · {group.memberNo}</span>}
            </h2>
            <ul className="space-y-3">
              {group.invoices.map((invoice) => (
                <InvoiceCard key={invoice.id} invoice={invoice} />
              ))}
            </ul>
          </section>
        ))
      )}

      {settled.length > 0 && (
        <section aria-labelledby="settled-heading" className="space-y-3">
          <h2 id="settled-heading" className="text-lg font-semibold">
            Paid and waived
          </h2>
          <ul className="divide-y rounded-xl border bg-card">
            {settled.map((invoice) => (
              <SettledItem key={invoice.id} invoice={invoice} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function SettledItem({ invoice }: { invoice: MySettledInvoice }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium break-words">
          Invoice {invoice.invoiceNo} <span className="font-normal text-muted-foreground">· {invoice.orgName}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          Period: {formatPeriod(invoice.periodStart, invoice.periodEnd)}
          {invoice.paidAt ? ` · Paid ${formatManilaDate(invoice.paidAt)}` : ""}
        </p>
        {invoice.status === "waived" && invoice.waivedReason && (
          <p className="text-xs break-words">
            <span className="font-medium">Waived:</span> {invoice.waivedReason}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <Amount centavos={invoice.amountCentavos} className="font-semibold" />
        <InvoiceStatusBadge status={invoice.status} />
        {invoice.receipt && (
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-8">
            <a href={`/invoices/receipts/${invoice.receipt.id}`}>
              <Download aria-hidden="true" />
              Receipt {invoice.receipt.receiptNo}
              <span className="sr-only"> for invoice {invoice.invoiceNo} (PDF)</span>
            </a>
          </Button>
        )}
      </div>
    </li>
  );
}

function InvoiceCard({ invoice }: { invoice: MyOpenInvoice }) {
  const pending = pendingPayment(invoice.payments);
  const rejected = lastRejectedPayment(invoice.payments);
  const headingId = `invoice-${invoice.id}`;
  // MEM-06-5: some of the invoice is already confirmed as paid.
  const partlyPaid = invoice.paidCentavos > 0;

  return (
    <li aria-labelledby={headingId} className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold">
            Invoice {invoice.invoiceNo}
          </h3>
          <p className="text-xs text-muted-foreground">Period: {formatPeriod(invoice.periodStart, invoice.periodEnd)}</p>
        </div>
        <dl className="sm:text-right">
          <dt className="sr-only">{partlyPaid ? "Balance" : "Amount"}</dt>
          <dd className="text-xl font-semibold">
            <Amount centavos={partlyPaid ? invoice.balanceCentavos : invoice.amountCentavos} />
            {partlyPaid && <span className="text-sm font-normal text-muted-foreground"> left to pay</span>}
          </dd>
          <dt className="sr-only">Due date</dt>
          <dd className="text-sm text-muted-foreground">Due {formatMemberDate(invoice.dueOn)}</dd>
        </dl>
      </div>

      {partlyPaid && <PartialPaymentSummary invoice={invoice} />}

      {pending ? (
        <div role="status" className="flex flex-wrap items-start gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
          <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            Proof of {formatPhp(pending.amount_centavos)} sent {formatManilaDate(pending.created_at)} ·{" "}
            {PAYMENT_METHOD_LABELS[pending.method]}
            {pending.reference_no ? ` · Ref ${pending.reference_no}` : ""}. The treasurer will check it against their
            records; this invoice stays unpaid until then.
          </span>
          <PaymentStatusBadge status="pending" />
        </div>
      ) : (
        <>
          {rejected && (
            <FormAlert>
              Rejected: your proof sent {formatManilaDate(rejected.created_at)} was not accepted
              {rejected.rejected_reason ? `. Reason: “${rejected.rejected_reason}”.` : "."} Check the amount and
              reference number, then send a new proof.
            </FormAlert>
          )}
          <PaymentProofForm invoiceId={invoice.id} invoiceNo={invoice.invoiceNo} balanceCentavos={invoice.balanceCentavos} />
        </>
      )}
    </li>
  );
}

/**
 * MEM-06-5: a partly paid invoice shows the invoice amount, what is confirmed as paid, the balance
 * and a receipt for each confirmed payment. The invoice stays unpaid until the balance is ₱0.00.
 */
function PartialPaymentSummary({ invoice }: { invoice: MyOpenInvoice }) {
  const confirmed = invoice.payments.filter((p) => p.status === "confirmed");
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm">
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Invoice amount</dt>
        <dd className="text-right">
          <Amount centavos={invoice.amountCentavos} />
        </dd>
        <dt className="text-muted-foreground">Amount paid</dt>
        <dd className="text-right">
          <Amount centavos={invoice.paidCentavos} />
        </dd>
        <dt className="font-medium">Balance</dt>
        <dd className="text-right font-semibold">
          <Amount centavos={invoice.balanceCentavos} />
        </dd>
      </dl>
      <p className="text-xs text-muted-foreground">
        Partly paid. This invoice stays unpaid until the balance is paid and confirmed.
      </p>
      {confirmed.length > 0 && (
        <ul className="space-y-1" aria-label={`Confirmed payments for invoice ${invoice.invoiceNo}`}>
          {confirmed.map((payment) => (
            <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <Amount centavos={payment.amount_centavos} /> · {PAYMENT_METHOD_LABELS[payment.method]}
                {payment.reference_no ? ` · Ref ${payment.reference_no}` : ""}
              </span>
              {payment.receipt && (
                <Button asChild variant="outline" size="sm" className="h-11 sm:h-8">
                  <a href={`/invoices/receipts/${payment.receipt.id}`}>
                    <Download aria-hidden="true" />
                    Receipt {payment.receipt.receiptNo}
                    <span className="sr-only"> for a partial payment on invoice {invoice.invoiceNo} (PDF)</span>
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
