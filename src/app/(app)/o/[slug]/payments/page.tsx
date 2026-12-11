import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { CircleCheck, Download, FileText, History, Wallet } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { manilaToday } from "@/lib/domain/dashboard";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/invoices";
import { formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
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
          extends the membership and issues a receipt. Rejecting keeps the invoice open so the member can send a new
          proof.
        </p>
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
          <ul className="divide-y rounded-xl border bg-card">
            {reviewed.map((payment) => (
              <ReviewedItem key={payment.id} slug={org.slug} payment={payment} />
            ))}
          </ul>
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
          ? `Payment for ${payment.invoiceNo} confirmed. ${payment.memberName}'s invoice is paid${
              payment.receipt ? ` and receipt ${payment.receipt.receiptNo} was issued` : ""
            }.`
          : `Payment for ${payment.invoiceNo} rejected. The invoice stays open and ${payment.memberName} was emailed the reason.`}
      </span>
      {payment.receipt && (
        <a
          href={`/o/${slug}/receipts/${payment.receipt.id}`}
          className="inline-flex items-center gap-1 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Download aria-hidden="true" className="size-4" />
          Download receipt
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
  const amountMismatch = payment.amountCentavos !== payment.invoiceAmountCentavos;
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
          <p className="text-xl font-semibold tabular-nums">{amountLabel}</p>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Method</dt>
          <dd>{PAYMENT_METHOD_LABELS[payment.method]}</dd>
          <dt className="text-muted-foreground">Reference</dt>
          <dd className="font-mono break-all">{payment.referenceNo ?? "—"}</dd>
          <dt className="text-muted-foreground">Sent</dt>
          <dd>{formatManilaDate(payment.submittedAt)}</dd>
          <dt className="text-muted-foreground">Invoice amount</dt>
          <dd className="tabular-nums">
            {formatPhp(payment.invoiceAmountCentavos)}
            {amountMismatch && <Badge variant="destructive" className="ml-2">Does not match</Badge>}
          </dd>
        </dl>

        {payment.invoiceStatus !== "open" ? (
          <p className="text-sm text-muted-foreground">
            Invoice {payment.invoiceNo} is no longer open, so this payment can only be rejected.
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
          />
        ) : (
          <Badge variant="secondary">Pending review</Badge>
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

function ReviewedItem({ slug, payment }: { slug: string; payment: ReviewedPayment }) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium break-words">
          {payment.invoiceNo} <span className="font-normal text-muted-foreground">·</span> {payment.memberName}
        </p>
        <p className="text-xs text-muted-foreground">
          {PAYMENT_METHOD_LABELS[payment.method]}
          {payment.referenceNo ? ` · Ref ${payment.referenceNo}` : ""} · {payment.status === "confirmed" ? "Confirmed" : "Rejected"}
          {payment.reviewedBy ? ` by ${payment.reviewedBy}` : ""}
          {payment.reviewedAt ? ` on ${formatManilaDate(payment.reviewedAt)}` : ""}
        </p>
        {payment.rejectedReason && <p className="text-xs break-words">Reason: {payment.rejectedReason}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <span className="font-semibold tabular-nums">{formatPhp(payment.amountCentavos)}</span>
        <Badge variant={payment.status === "confirmed" ? "secondary" : "outline"}>
          {payment.status === "confirmed" ? "Confirmed" : "Rejected"}
        </Badge>
        {payment.receipt && (
          <a
            href={`/o/${slug}/receipts/${payment.receipt.id}`}
            className="inline-flex items-center gap-1 rounded-sm text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Download aria-hidden="true" className="size-4" />
            {payment.receipt.receiptNo}
            <span className="sr-only"> receipt (PDF)</span>
          </a>
        )}
      </div>
    </li>
  );
}
