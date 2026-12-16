import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import Link from "next/link";
import { CalendarClock, History, Hourglass, LayoutGrid, Mail } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { graceLeftLabel, lapsesOn, orgGraceDays } from "@/lib/domain/grace-lapse";
import { formatManilaDate } from "@/lib/domain/member-list";
import { MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { memberStatusExplanation } from "@/lib/domain/member-status-explanation";
import { formatPhp } from "@/lib/domain/money";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { formatPlainDate } from "@/lib/domain/plain-date";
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
import {
  getRenewalReminderEmails,
  getRenewalsOverview,
  REMINDER_EMAILS_LIMIT,
  RENEWALS_LIST_LIMIT,
  STATUS_CHANGES_LIMIT,
  type GraceRow,
  type ReminderEmailRow,
  type RenewalRow,
  type RenewalRun,
  type StatusChangeRow,
} from "@/lib/renewals";

import { RunRenewalsForm } from "./run-renewals-form";

export const metadata: Metadata = { title: "Renewals" };

const INVOICE_STATUS_LABELS = { open: "Open", paid: "Paid", waived: "Waived", void: "Void" } as const;

async function loadOverview(orgId: string, today: string, graceDays: number, withEmails: boolean) {
  try {
    const [overview, reminderEmails] = await Promise.all([
      getRenewalsOverview(orgId, today, graceDays),
      withEmails ? getRenewalReminderEmails(orgId) : Promise.resolve(null),
    ]);
    return { ok: true as const, ...overview, reminderEmails };
  } catch {
    return { ok: false as const };
  }
}

/**
 * Renewals (MEM-07-1): who the daily job handles in the next 30 days (Manila), their renewal
 * invoice, which of the 30/7/0-day reminders went out and which comes next, and the last runs.
 * MEM-07-2: members in their grace period (and when they lapse), and the latest grace, lapse and
 * reinstatement changes from member_status_history.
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
  const graceDays = orgGraceDays(org.settings);
  // MEM-07-4: the outbox is readable by owners, admins and platform admins only (RLS).
  const canSeeEmails = canManageOrganization(org.access) || org.access === "platform_admin";
  const overview = await loadOverview(org.id, today, graceDays, canSeeEmails);
  const graceRule =
    graceDays === 0
      ? "This organization has no grace period: a member who has not paid by the expiry date lapses the next day."
      : `A member who has not paid by the expiry date moves to the grace period the next day and lapses after ${graceDays} grace ${graceDays === 1 ? "day" : "days"}.`;

  return (
    <Page>
      <PageHeader
        title="Renewals"
        description={`Every day just after midnight (Manila time) the renewal job creates a renewal invoice for each active member whose membership ends in the next ${RENEWAL_LOOKAHEAD_DAYS} days, and emails a reminder 30 days before, 7 days before and on the expiry date. ${graceRule} Paying the renewal makes them active again. Lifetime levels, suspended and archived members are skipped. Running it again the same day changes nothing.`}
        actions={
          // MEM-07-5: the board with one-click reminders per list.
          <Button asChild variant="outline">
            <Link href={`/o/${org.slug}/renewals/board`}>
              <LayoutGrid aria-hidden="true" />
              Renewals board
            </Link>
          </Button>
        }
      />
      {canManageOrganization(org.access) && (
        <p className="text-sm text-muted-foreground">
          Change the grace period in <TextLink href={`/o/${org.slug}/settings`}>Settings</TextLink>.
        </p>
      )}

      {canRun && <RunRenewalsForm slug={org.slug} />}

      {!overview.ok ? (
        <Notice tone="error">We could not load the renewals. Reload the page to try again.</Notice>
      ) : (
        <>
          <PageSection
            id="due"
            title={`Due in the next ${RENEWAL_LOOKAHEAD_DAYS} days (${overview.due.length.toLocaleString("en-PH")})`}
            description={`As of ${formatPlainDate(today)} (Manila). Active members on a level that renews, by expiry date.`}
          >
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
          </PageSection>

          <PageSection
            id="grace"
            title={`In grace period (${overview.grace.length.toLocaleString("en-PH")})`}
            description={`Expired members who have not paid yet. They keep their benefits until the grace period ends (${graceDays} ${graceDays === 1 ? "day" : "days"} after expiry), then lapse.`}
          >
            {overview.grace.length === 0 ? (
              <EmptyState
                icon={Hourglass}
                headingLevel="h3"
                title="No one is in the grace period"
                description="Members who do not pay by their expiry date appear here until they pay or lapse."
              />
            ) : (
              <ul aria-labelledby="grace-heading" className="space-y-3">
                {overview.grace.map((row) => (
                  <GraceItem key={row.memberId} row={row} slug={org.slug} graceDays={graceDays} />
                ))}
              </ul>
            )}
            {overview.grace.length >= RENEWALS_LIST_LIMIT && (
              <p className="text-sm text-muted-foreground">
                Showing the first {RENEWALS_LIST_LIMIT.toLocaleString("en-PH")} members.
              </p>
            )}
          </PageSection>

          <PageSection
            id="changes"
            title="Recent grace, lapse and reinstatement"
            description={`The last ${STATUS_CHANGES_LIMIT} changes from the status history, with their reason.`}
          >
            {overview.changes.length === 0 ? (
              <EmptyState
                icon={History}
                headingLevel="h3"
                title="No status changes yet"
                description="Moves to grace or lapsed, and members made active again by a payment, appear here."
              />
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {overview.changes.map((change) => (
                  <StatusChangeItem key={change.id} change={change} slug={org.slug} />
                ))}
              </ul>
            )}
          </PageSection>

          {overview.reminderEmails && (
            <PageSection
              id="reminder-emails"
              title="Reminder emails"
              description={`The last ${REMINDER_EMAILS_LIMIT} renewal reminders in the outbox, as the member reads them. No real email is sent.`}
            >
              {overview.reminderEmails.length === 0 ? (
                <EmptyState
                  icon={Mail}
                  headingLevel="h3"
                  title="No reminder emails yet"
                  description="The renewal job queues a reminder 30 days before, 7 days before and on the expiry date."
                />
              ) : (
                <ul aria-labelledby="reminder-emails-heading" className="space-y-3">
                  {overview.reminderEmails.map((email) => (
                    <ReminderEmailItem key={email.id} email={email} />
                  ))}
                </ul>
              )}
            </PageSection>
          )}

          <PageSection id="runs" title="Recent runs">
            {overview.runs.length === 0 ? (
              <p className="text-sm text-muted-foreground">The renewal job has not run for this organization yet.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {overview.runs.map((run) => (
                  <RunItem key={run.id} run={run} />
                ))}
              </ul>
            )}
          </PageSection>
        </>
      )}
    </Page>
  );
}

function RenewalItem({ row, slug }: { row: RenewalRow; slug: string }) {
  const headingId = `renewal-${row.memberId}`;
  return (
    <li aria-labelledby={headingId} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold break-words">
            <TextLink href={`/o/${slug}/members/${row.memberId}`}>{row.fullName}</TextLink>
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
          <dd>{formatPlainDate(row.expiresOn)}</dd>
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
              ? `${MILESTONE_LABELS[row.next.milestone]} · ${formatPlainDate(row.next.on)}`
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
        <span className="font-medium">{formatPlainDate(run.run_on)}</span>{" "}
        <span className="text-muted-foreground">
          · {run.trigger === "manual" ? "Run by an officer" : "Daily job"} · {formatManilaDate(run.created_at)}
        </span>
      </span>
      <span>
        {run.invoices_created.toLocaleString("en-PH")} invoices · {run.reminders_queued.toLocaleString("en-PH")}{" "}
        reminders · {run.moved_to_grace.toLocaleString("en-PH")} to grace · {run.lapsed.toLocaleString("en-PH")} lapsed
        {run.failures > 0 && (
          <span className="text-destructive"> · {run.failures.toLocaleString("en-PH")} skipped after an error</span>
        )}
      </span>
    </li>
  );
}

function GraceItem({ row, slug, graceDays }: { row: GraceRow; slug: string; graceDays: number }) {
  const headingId = `grace-${row.memberId}`;
  return (
    <li aria-labelledby={headingId} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold break-words">
            <TextLink href={`/o/${slug}/members/${row.memberId}`}>{row.fullName}</TextLink>
          </h3>
          <p className="text-sm text-muted-foreground">
            {row.memberNo ?? "—"} · {row.levelName}
          </p>
        </div>
        <Badge variant={row.graceDaysLeft <= 7 ? "destructive" : "secondary"} className="w-fit">
          {graceLeftLabel(row.graceDaysLeft)}
        </Badge>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4">
          <dt className="text-muted-foreground">Status</dt>
          <dd>
            <span className="font-medium">{MEMBER_STATUS_LABELS.grace}</span>: {memberStatusExplanation("grace")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Expired on</dt>
          <dd>{formatPlainDate(row.expiresOn)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Grace ends</dt>
          <dd>{formatPlainDate(row.graceEndsOn)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Lapses on</dt>
          <dd>{formatPlainDate(lapsesOn(row.expiresOn, graceDays))} if still unpaid</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Renewal invoice</dt>
          <dd>
            {row.invoice
              ? `${row.invoice.invoiceNo} · ${formatPhp(row.invoice.amountCentavos)} · ${INVOICE_STATUS_LABELS[row.invoice.status]}`
              : "None"}
          </dd>
        </div>
      </dl>
    </li>
  );
}

function StatusChangeItem({ change, slug }: { change: StatusChangeRow; slug: string }) {
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
      <span className="min-w-0">
        <TextLink href={`/o/${slug}/members/${change.memberId}`} className="font-medium">
          {change.fullName}
        </TextLink>{" "}
        <span className="text-muted-foreground">
          · {change.fromStatus ? MEMBER_STATUS_LABELS[change.fromStatus] : "New"} <span aria-hidden="true">→</span>
          <span className="sr-only">to</span> {MEMBER_STATUS_LABELS[change.toStatus]}
        </span>
        {change.reason && <span className="block break-words text-muted-foreground">{change.reason}</span>}
      </span>
      <span className="shrink-0 text-muted-foreground">{formatManilaDate(change.changedAt)}</span>
    </li>
  );
}

/** MEM-07-4: one queued reminder email; wraps at 375 px (no sideways scrolling). */
function ReminderEmailItem({ email }: { email: ReminderEmailRow }) {
  const headingId = `reminder-email-${email.id}`;
  return (
    <li aria-labelledby={headingId} className="space-y-2 rounded-xl border bg-card p-4 text-sm">
      <h3 id={headingId} className="font-semibold break-words">
        {email.subject}
      </h3>
      <p className="break-words text-muted-foreground">
        To <span className="break-all">{email.toEmail}</span> · {email.status === "queued" ? "Queued" : email.status === "sent" ? "Sent" : "Not sent"} on{" "}
        {formatManilaDate(email.createdAt)}
      </p>
      <p className="whitespace-pre-line break-words">{email.text}</p>
    </li>
  );
}
