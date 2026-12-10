import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
import { getMyOpenInvoices, getMyPortalMembership } from "@/lib/member-portal";

export const metadata: Metadata = { title: "Open invoices" };

function formatPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return "One-time";
  return `${formatMemberDate(start)} – ${formatMemberDate(end)}`;
}

/**
 * The open invoices of one of the signed-in member's memberships (dashboard quick action).
 * Someone else's member id, or a malformed one, shows 404 (see getMyPortalMembership).
 * Paying and uploading proof is part of Dues & invoices (MEM-06).
 */
export default async function MembershipInvoicesPage({ params }: PageProps<"/memberships/[memberId]/invoices">) {
  await requireUser();
  const { memberId } = await params;
  const membership = await getMyPortalMembership(memberId);
  if (!membership) notFound();
  const invoices = await getMyOpenInvoices(membership);
  const { openDues } = membership.summary;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href={`/memberships/${membership.memberId}`}>
          <ArrowLeft aria-hidden="true" />
          {membership.orgName}
        </Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Open invoices</h1>
        <p className="text-sm text-muted-foreground break-words">{membership.orgName}</p>
      </div>

      {invoices.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No open invoices"
          description="You have nothing to pay for this membership right now."
          action={
            <Button asChild variant="outline">
              <Link href="/">Back to dashboard</Link>
            </Button>
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Total due: {openDues.formatted}</h2>
            </CardTitle>
            <CardDescription>
              {invoices.length === 1 ? "1 open invoice" : `${invoices.length} open invoices`}. To pay, go to{" "}
              <Link href="/invoices" className="font-medium text-foreground underline underline-offset-4">
                Dues &amp; invoices
              </Link>
              .
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {invoices.map((invoice) => (
                <li key={invoice.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">Invoice {invoice.invoiceNo}</p>
                    <p className="text-xs text-muted-foreground">
                      Period: {formatPeriod(invoice.periodStart, invoice.periodEnd)}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <p className="font-semibold tabular-nums">{formatPhp(invoice.amountCentavos)}</p>
                    <p className="text-xs text-muted-foreground">Due {formatMemberDate(invoice.dueOn)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
