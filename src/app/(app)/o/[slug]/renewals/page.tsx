import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { CalendarClock } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { formatPhp } from "@/lib/domain/money";
import {
  canRunRenewals,
  canViewRenewals,
  daysLeftLabel,
  manilaToday,
  MILESTONE_LABELS,
  REMINDER_MILESTONES,
  RENEWAL_LOOKAHEAD_DAYS,
} from "@/lib/domain/renewals";
import { getOrganizationBySlug } from "@/lib/orgs";
import { getRenewalsOverview, RENEWALS_LIST_LIMIT, type RenewalRow, type RenewalRun } from "@/lib/renewals";

import { RunRenewalsForm } from "./run-renewals-form";

export const metadata: Metadata = { title: "Renewals" };

const INVOICE_STATUS_LABELS = { open: "Open", paid: "Paid", waived: "Waived", void: "Void" } as const;

async function loadOverview(orgId: string, today: string) {
  try {
    return { ok: true as const, ...(await getRenewalsOverview(orgId, today)) };
  } catch {
    return { ok: false as const };
  }
}

/**
 * Renewals (MEM-07-1): who the daily job handles in the next 30 days (Manila), their renewal
 * invoice, which of the 30/7/0-day reminders went out and which comes next, and the last runs.
 * Owners, admins and treasurers can run today's job now; platform admins see it read-only;
 * members get 403. loading.tsx and error.tsx cover the other states.
 */
export default async function RenewalsPage({ params }: PageProps<"/o/[slug]/renewals">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewRenewals(org.access)) forbidden();

  const canRun = canRunRenewals(org.access);
  const today = manilaToday(new Date());
  const overview = await loadOverview(org.id, today);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Renewals</h1>
        <p className="text-sm text-muted-foreground">
          Every day just after midnight (Manila time) the renewal job creates a renewal invoice for each active member
          whose membership ends in the next {RENEWAL_LOOKAHEAD_DAYS} days, and emails a reminder 30 days before, 7 days
          before and on the expiry date. Lifetime levels, suspended and archived members are skipped. Running it again
          never creates a second invoice or email.
        </p>
      </div>

      {canRun && <RunRenewalsForm slug={org.slug} />}

      {!overview.ok ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          We could not load the renewals. Reload the page to try again.
        </p>
      ) : (
        <>
          <section aria-labelledby="due-heading" className="space-y-3">
            <h2 id="due-heading" className="text-lg font-semibold">
              Due in the next {RENEWAL_LOOKAHEAD_DAYS} days ({overview.due.length.toLocaleString("en-PH")})
            </h2>
            <p className="text-sm text-muted-foreground">
              As of {formatMemberDate(today)} (Manila). Active members on a level that renews, by expiry date.
            </p>
            {overview.due.length === 0 ? (
              <EmptyState
                icon={CalendarClock}
                headingLevel="h3"
                title="No renewals due"
                description={`No active member's membership ends in the next ${RENEWAL_LOOKAHEAD_DAYS} days.`}
              />
            ) : (
              <ul aria-labelledby="due-heading" className="space-y-3">
                {overview.due.map((row) => (
                  <RenewalItem key={row.memberId} row={row} slug={org.slug} />
                ))}
              </ul>
            )}
            {overview.due.length >= RENEWALS_LIST_LIMIT && (
              <p className="text-sm text-muted-foreground">
                Showing the first {RENEWALS_LIST_LIMIT.toLocaleString("en-PH")} members.
              </p>
            )}
          </section>

          <section aria-labelledby="runs-heading" className="space-y-3">
            <h2 id="runs-heading" className="text-lg font-semibold">
              Recent runs
            </h2>
            {overview.runs.length === 0 ? (
              <p className="text-sm text-muted-foreground">The renewal job has not run for this organization yet.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {overview.runs.map((run) => (
                  <RunItem key={run.id} run={run} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function RenewalItem({ row, slug }: { row: RenewalRow; slug: string }) {
  const headingId = `renewal-${row.memberId}`;
  return (
    <li aria-labelledby={headingId} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold break-words">
            <Link
              href={`/o/${slug}/members/${row.memberId}`}
              className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {row.fullName}
            </Link>
          </h3>
          <p className="text-sm text-muted-foreground">
            {row.memberNo ?? "—"} · {row.levelName}
          </p>
        </div>
        <Badge variant={row.daysLeft <= 7 ? "destructive" : "secondary"} className="w-fit">
          {daysLeftLabel(row.daysLeft)}
        </Badge>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Expires on</dt>
          <dd>{formatMemberDate(row.expiresOn)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Renewal invoice</dt>
          <dd>
            {row.invoice
              ? `${row.invoice.invoiceNo} · ${formatPhp(row.invoice.amountCentavos)} · ${INVOICE_STATUS_LABELS[row.invoice.status]}`
              : "Created on the next run"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Reminders sent</dt>
          <dd>
            {row.remindersSent.length === 0
              ? "None yet"
              : REMINDER_MILESTONES.filter((m) => row.remindersSent.includes(m))
                  .map((m) => MILESTONE_LABELS[m])
                  .join(", ")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Next reminder</dt>
          <dd>
            {row.next
              ? `${MILESTONE_LABELS[row.next.milestone]} · ${formatMemberDate(row.next.on)}`
              : row.invoice && row.invoice.status !== "open"
                ? `None: renewal ${INVOICE_STATUS_LABELS[row.invoice.status].toLowerCase()}`
                : "None: all sent"}
          </dd>
        </div>
      </dl>
    </li>
  );
}

function RunItem({ run }: { run: RenewalRun }) {
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span>
        <span className="font-medium">{formatMemberDate(run.run_on)}</span>{" "}
        <span className="text-muted-foreground">
          · {run.trigger === "manual" ? "Run by an officer" : "Daily job"} · {formatManilaDate(run.created_at)}
        </span>
      </span>
      <span>
        {run.invoices_created.toLocaleString("en-PH")} invoices · {run.reminders_queued.toLocaleString("en-PH")}{" "}
        reminders
        {run.failures > 0 && (
          <span className="text-destructive"> · {run.failures.toLocaleString("en-PH")} skipped after an error</span>
        )}
      </span>
    </li>
  );
}
