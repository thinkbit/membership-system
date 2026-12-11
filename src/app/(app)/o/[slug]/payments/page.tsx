import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { BarChart3, CircleCheck, Download, FileText, History, Wallet } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Amount } from "@/components/dues/amount";
import { PaymentStatusBadge } from "@/components/dues/status-badge";
import { Badge } from "@/components/ui/badge";
import { manilaToday } from "@/lib/domain/dashboard";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/invoices";
import { formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
import { confirmOutcome } from "@/lib/domain/partial-payments";
import { canReviewPayments, canViewPayments, describeMembershipChange, membershipAfterPayment } from "@/lib/domain/payments";
import { getOrganizationBySlug } from "@/lib/orgs";
import {
  getPaymentQueue,
  getReviewedPayments,
  membershipYearOf,
  PAYMENT_QUEUE_LIMIT,
  type QueuedPayment,
  type ReviewedPayment,
} from "@/lib/payments";

import { ReviewPaymentForm } from "./review-payment-form";

export const metadata: Metadata = { title: "Payments" };

function formatPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return "One-time";
  if (!end) return `From ${formatMemberDate(start)}`;
  return `${formatMemberDate(start)} – ${formatMemberDate(end)}`;
}

/**
 * Payments queue (MEM-06-2): owners, admins and treasurers see every pending GCash / bank proof
 * (oldest first) with the proof image, amount, method and reference, and confirm or reject it.
 * Confirming marks the invoice paid, activates or extends the member and issues a receipt;
 * rejecting keeps the invoice open for a new proof. Below, the latest reviewed payments with who
 * reviewed them and the receipt PDF. Platform admins read only; members get 403.
 * loading.tsx and error.tsx cover the other states.
 */
export default async function PaymentsPage({ params, searchParams }: PageProps<"/o/[slug]/payments">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewPayments(org.access)) forbidden();

  const canReview = canReviewPayments(org.access);
  const [queue, reviewed] = await Promise.all([getPaymentQueue(org.id), getReviewedPayments(org.id)]);
  const today = manilaToday(new Date());
  const membershipYear = membershipYearOf(org.settings);
  const justReviewed =
    typeof query.reviewed === "string" ? reviewed.find((p) => p.id === query.reviewed) : undefined;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
        <p className="text-sm text-muted-foreground">
          Check each proof against your GCash or bank records before confirming. Confirming marks the invoice paid,
          extends the membership and issues a receipt. Rejecting keeps the invoice unpaid so the member can send a new
          proof. A partial payment gets its own receipt and the invoice stays unpaid until the balance is paid.
        </p>
        <Link
          href={`/o/${org.slug}/payments/report`}
          className="inline-flex min-h-11 items-center gap-1 rounded-sm text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-0"
        >
          <BarChart3 aria-hidden="true" className="size-4" />
          Payments report
        </Link>
      </div>

      {justReviewed && <ReviewedNotice slug={org.slug} payment={justReviewed} />}

      <section aria-labelledby="queue-heading" className="space-y-3">
        <h2 id="queue-heading" className="text-lg font-semibold">
          Waiting for review{queue.length > 0 && <span className="font-normal text-muted-foreground"> ({queue.length})</span>}
        </h2>
        {queue.length === 0 ? (
          <EmptyState
            icon={Wallet}
            headingLevel="h3"
            title="No payments to review"
            description="When a member sends a GCash or bank-transfer proof, it shows up here."
            action={
              <Link
                href={`/o/${org.slug}/invoices`}
                className="text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                Go to invoices
              </Link>
            }
          />
        ) : (
          <>
            <ul className="space-y-4">
              {queue.map((payment) => (
                <QueueItem
                  key={payment.id}
                  slug={org.slug}
                  payment={payment}
                  canReview={canReview}
                  confirmEffect={describeMembershipChange(
                    payment.member.fullName,
                    { status: payment.member.status, joinedOn: payment.member.joinedOn, expiresOn: payment.member.expiresOn },
                    membershipAfterPayment(
                      { status: payment.member.status, joinedOn: payment.member.joinedOn, expiresOn: payment.member.expiresOn },
                      {
                        periodStart: payment.periodStart,
                        periodEnd: payment.periodEnd,
                        levelPeriod: payment.member.levelPeriod,
                        membershipYear,
                      },
                      today,
                    ),
                    formatMemberDate,
                  )}
                />
              ))}
            </ul>
            {queue.length >= PAYMENT_QUEUE_LIMIT && (
              <p className="text-sm text-muted-foreground">
                Showing the oldest {PAYMENT_QUEUE_LIMIT} proofs. Review these to see the rest.
              </p>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="reviewed-heading" className="space-y-3">
        <h2 id="reviewed-heading" className="text-lg font-semibold">
          Recently reviewed
        </h2>
        {reviewed.length === 0 ? (
          <EmptyState
            icon={History}
            headingLevel="h3"
            title="Nothing reviewed yet"
            description="Confirmed and rejected payments, with their receipts, are listed here."
          />
        ) : (
          <ReviewedList slug={org.slug} reviewed={reviewed} />
        )}
      </section>
    </div>
  );
}

function ReviewedNotice({ slug, payment }: { slug: string; payment: ReviewedPayment }) {
  return (
    <div role="status" className="flex flex-wrap items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
      <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        {payment.status === "confirmed"
          ? `Payment for ${payment.invoiceNo} confirmed${
              payment.invoiceStatus === "open" ? ` as a partial payment. The invoice stays unpaid` : `. ${payment.memberName}'s invoice is paid`
            }${payment.receipt ? ` and receipt ${payment.receipt.receiptNo} was issued` : ""}.`
          : `Payment for ${payment.invoiceNo} rejected. The invoice stays unpaid and ${payment.memberName} was emailed the reason.`}
      </span>
      {payment.receipt && (
        <a
          href={`/o/${slug}/receipts/${payment.receipt.id}`}
          className="inline-flex items-center gap-1 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Download aria-hidden="true" className="size-4" />
          Download receipt {payment.receipt.receiptNo}
          <span className="sr-only"> (PDF)</span>
        </a>
      )}
    </div>
  );
}

function QueueItem({
  slug,
  payment,
  canReview,
  confirmEffect,
}: {
  slug: string;
  payment: QueuedPayment;
  canReview: boolean;
  confirmEffect: string;
}) {
  const headingId = `payment-${payment.id}`;
  const amountLabel = formatPhp(payment.amountCentavos);
  // MEM-06-5: compare with what is left to pay, not the whole invoice.
  const outcome = confirmOutcome(payment.invoiceAmountCentavos, payment.invoicePaidCentavos, payment.amountCentavos);
  const balanceCentavos = payment.invoiceAmountCentavos - payment.invoicePaidCentavos;
  return (
    <li aria-labelledby={headingId} className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6 md:grid-cols-[minmax(0,16rem)_1fr]">
      <ProofPreview payment={payment} />
      <div className="min-w-0 space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 id={headingId} className="font-semibold break-words">
              <Link
                href={`/o/${slug}/members/${payment.member.id}`}
                className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {payment.member.fullName}
              </Link>
              {payment.member.memberNo && (
                <span className="font-normal text-muted-foreground"> ({payment.member.memberNo})</span>
              )}
            </h3>
            <p className="text-xs text-muted-foreground">
              Invoice {payment.invoiceNo} · Period {formatPeriod(payment.periodStart, payment.periodEnd)}
            </p>
          </div>
          <p className="text-xl font-semibold sm:text-right">
            <span className="sr-only">Amount paid: </span>
            <Amount centavos={payment.amountCentavos} />
          </p>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Method</dt>
          <dd>{PAYMENT_METHOD_LABELS[payment.method]}</dd>
          <dt className="text-muted-foreground">Reference</dt>
          <dd className="font-mono break-all">{payment.referenceNo ?? "—"}</dd>
          <dt className="text-muted-foreground">Sent</dt>
          <dd>{formatManilaDate(payment.submittedAt)}</dd>
          <dt className="text-muted-foreground">Invoice amount</dt>
          <dd>
            <Amount centavos={payment.invoiceAmountCentavos} />
          </dd>
          {payment.invoicePaidCentavos > 0 && (
            <>
              <dt className="text-muted-foreground">Already paid</dt>
              <dd>
                <Amount centavos={payment.invoicePaidCentavos} />
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Balance</dt>
          <dd>
            <Amount centavos={Math.max(balanceCentavos, 0)} />
            {outcome.kind === "partial" && (
              <Badge variant="secondary" className="ml-2">
                Partial payment
              </Badge>
            )}
            {outcome.kind === "exceeds" && (
              <Badge variant="destructive" className="ml-2">
                More than the balance
              </Badge>
            )}
          </dd>
        </dl>

        {outcome.kind === "partial" && payment.invoiceStatus === "open" && (
          <p className="text-sm text-muted-foreground">
            After confirming, {formatPhp(outcome.balanceCentavos)} is still to be paid on {payment.invoiceNo}.
          </p>
        )}
        {outcome.kind === "exceeds" && payment.invoiceStatus === "open" && (
          <p className="text-sm text-muted-foreground">
            This payment is more than the balance, so it cannot be confirmed. Reject it so the member can send the right
            amount.
          </p>
        )}

        {payment.invoiceStatus !== "open" ? (
          <p className="text-sm text-muted-foreground">
            Invoice {payment.invoiceNo} is already paid, waived or cancelled, so this payment can only be rejected.
          </p>
        ) : null}

        {canReview ? (
          <ReviewPaymentForm
            slug={slug}
            paymentId={payment.id}
            memberName={payment.member.fullName}
            invoiceNo={payment.invoiceNo}
            amountLabel={amountLabel}
            confirmEffect={confirmEffect}
            balanceAfterLabel={outcome.kind === "partial" ? formatPhp(outcome.balanceCentavos) : undefined}
          />
        ) : (
          <PaymentStatusBadge status="pending" />
        )}
      </div>
    </li>
  );
}

function ProofPreview({ payment }: { payment: QueuedPayment }) {
  const { kind, url } = payment.proof;
  if (!url) {
    return (
      <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        The proof file could not be loaded.
      </div>
    );
  }
  if (kind === "pdf") {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border bg-muted/40 p-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <FileText aria-hidden="true" className="size-8 text-muted-foreground" />
        Open PDF proof<span className="sr-only"> for invoice {payment.invoiceNo} (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="block overflow-hidden rounded-lg border bg-muted/40 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {/* A short-lived signed Storage URL: next/image would need the Storage host configured. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={`Payment proof from ${payment.member.fullName} for invoice ${payment.invoiceNo}`}
        className="max-h-96 w-full object-contain"
        loading="lazy"
      />
      <span className="sr-only">(opens the full image in a new tab)</span>
    </a>
  );
}

const linkClass =
  "inline-flex items-center gap-1 rounded-sm text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

function reviewedBy(payment: ReviewedPayment): string {
  const parts = [payment.reviewedBy ? `by ${payment.reviewedBy}` : "", payment.reviewedAt ? `on ${formatManilaDate(payment.reviewedAt)}` : ""];
  const text = parts.filter(Boolean).join(" ");
  return text ? `Reviewed ${text}` : "";
}

function ReceiptLink({ slug, payment }: { slug: string; payment: ReviewedPayment }) {
  if (!payment.receipt) return null;
  return (
    <a href={`/o/${slug}/receipts/${payment.receipt.id}`} className={`${linkClass} min-h-11 whitespace-nowrap md:min-h-0`}>
      <Download aria-hidden="true" className="size-4" />
      Receipt {payment.receipt.receiptNo}
      <span className="sr-only"> for {payment.invoiceNo} (PDF)</span>
    </a>
  );
}

/**
 * Recently reviewed (MEM-06-4): a table from the md breakpoint (amounts right-aligned), one card
 * per payment on phones. Only one of the two is displayed.
 */
function ReviewedList({ slug, reviewed }: { slug: string; reviewed: ReviewedPayment[] }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden">
        {reviewed.map((payment) => (
          <li key={payment.id} className="space-y-1 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 font-medium break-words">
                {payment.invoiceNo} <span className="font-normal text-muted-foreground">·</span> {payment.memberName}
              </p>
              <Amount centavos={payment.amountCentavos} className="text-right font-semibold" />
            </div>
            <p className="text-xs text-muted-foreground">
              {PAYMENT_METHOD_LABELS[payment.method]}
              {payment.referenceNo ? ` · Ref ${payment.referenceNo}` : ""}
              {reviewedBy(payment) ? ` · ${reviewedBy(payment)}` : ""}
            </p>
            {payment.rejectedReason && <p className="text-xs break-words">Reason: {payment.rejectedReason}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <PaymentStatusBadge status={payment.status} />
              <ReceiptLink slug={slug} payment={payment} />
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Recently reviewed payments, newest first</caption>
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Invoice
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Member
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Method and reference
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Amount
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Receipt
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {reviewed.map((payment) => (
              <tr key={payment.id} className="align-top">
                <th scope="row" className="px-4 py-3 text-left font-medium whitespace-nowrap">
                  {payment.invoiceNo}
                </th>
                <td className="px-4 py-3 break-words">
                  {payment.memberName}
                  {payment.rejectedReason && (
                    <p className="mt-0.5 text-xs break-words">Reason: {payment.rejectedReason}</p>
                  )}
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {PAYMENT_METHOD_LABELS[payment.method]}
                  {payment.referenceNo && <span className="block font-mono text-xs break-all">{payment.referenceNo}</span>}
                </td>
                <td className="px-4 py-3 text-right font-semibold">
                  <Amount centavos={payment.amountCentavos} />
                </td>
                <td className="px-4 py-3">
                  <PaymentStatusBadge status={payment.status} />
                  <span className="mt-1 block text-xs text-muted-foreground">{reviewedBy(payment)}</span>
                </td>
                <td className="px-4 py-3">
                  {payment.receipt ? <ReceiptLink slug={slug} payment={payment} /> : <span className="text-muted-foreground">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
