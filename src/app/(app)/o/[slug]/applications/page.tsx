import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Download, FileCheck } from "lucide-react";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { linkClass, TextLink } from "@/components/text-link";
import { Badge } from "@/components/ui/badge";
import {
  getApplicationCounts,
  getApplications,
  getCustomFieldLabels,
  type ApplicationRow,
} from "@/lib/applications";
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUSES,
  canReviewApplications,
  canViewApplications,
  decisionMessage,
  describeAnswers,
  type DescribedAnswer,
  parseQueueStatus,
  type ApplicationStatus,
} from "@/lib/domain/application-review";
import { manilaToday } from "@/lib/domain/dashboard";
import { firstInvoiceAmountLabel, firstYearDues } from "@/lib/domain/first-year-dues";
import { formatLevelDues } from "@/lib/domain/membership-level";
import type { MembershipYear } from "@/lib/domain/organization-settings";
import { formatManilaDate } from "@/lib/domain/member-list";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Applications" };

const EMPTY_STATES: Record<ApplicationStatus, { title: string; description: string }> = {
  submitted: {
    title: "No applications waiting",
    description: "New applications from the join page show up here. Auto-approve levels skip the queue.",
  },
  approved: { title: "No approved applications yet", description: "Applications you approve are listed here." },
  rejected: { title: "No rejected applications", description: "Applications you reject are listed here with your note." },
};

/** Confirmation after a decision (?decided=<application id>), built from the saved rows. */
async function loadDecision(orgId: string, raw: unknown): Promise<string | null> {
  const id = z.uuid().safeParse(raw);
  if (!id.success) return null;
  const supabase = await createClient();
  const { data: app } = await supabase
    .from("applications")
    .select("applicant_name, status, member_id")
    .eq("org_id", orgId)
    .eq("id", id.data)
    .maybeSingle();
  if (!app || app.status === "submitted") return null;
  if (app.status === "rejected" || !app.member_id) return decisionMessage(app.applicant_name, { status: "rejected" });
  const [{ data: member }, { data: invoice }] = await Promise.all([
    supabase.from("members").select("member_no").eq("org_id", orgId).eq("id", app.member_id).maybeSingle(),
    supabase
      .from("invoices")
      .select("invoice_no")
      .eq("org_id", orgId)
      .eq("member_id", app.member_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  return decisionMessage(app.applicant_name, {
    status: "approved",
    memberNo: member?.member_no ?? "—",
    invoiceNo: invoice?.invoice_no ?? "—",
  });
}

async function loadQueue(orgId: string, status: ApplicationStatus) {
  try {
    const [applications, counts, levels, fields] = await Promise.all([
      getApplications(orgId, status),
      getApplicationCounts(orgId),
      getOrgLevels(orgId),
      getCustomFieldLabels(orgId),
    ]);
    return { ok: true as const, applications, counts, levels, fields };
  } catch {
    return { ok: false as const };
  }
}

/**
 * Review queue (MEM-04-2): owners and admins approve or reject submitted applications. Platform
 * admins see it read-only; treasurers and members get 403. loading.tsx and error.tsx cover the
 * other states; a failed decision shows its message on the card.
 */
export default async function ApplicationsPage({ params, searchParams }: PageProps<"/o/[slug]/applications">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewApplications(org.access)) forbidden();

  const canReview = canReviewApplications(org.access);
  const status = parseQueueStatus(query.status);
  const [result, decided] = await Promise.all([loadQueue(org.id, status), loadDecision(org.id, query.decided)]);
  const basePath = `/o/${org.slug}/applications`;
  // MEM-03-5: what the first invoice will be if an application is approved today (Manila).
  const membershipYear: MembershipYear = org.settings.membership_year === "anniversary" ? "anniversary" : "calendar";
  const today = manilaToday(new Date());

  return (
    <Page>
      <PageHeader
        title="Applications"
        description={
          canReview
            ? `Approve or reject applications to ${org.name}. Approving creates the member with the next member number and an open first invoice; the applicant gets an email either way.`
            : `Applications to ${org.name}, read-only.`
        }
      />

      {decided && <Notice tone="success">{decided}</Notice>}

      {!result.ok ? (
        <Notice tone="error">We could not load the applications. Reload the page to try again.</Notice>
      ) : (
        <>
          <nav aria-label="Filter applications by status" className="flex flex-wrap gap-2">
            {APPLICATION_STATUSES.map((s) => (
              <Link
                key={s}
                href={s === "submitted" ? basePath : `${basePath}?status=${s}`}
                aria-current={s === status ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full border px-4 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:min-h-9",
                  s === status ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                )}
              >
                {APPLICATION_STATUS_LABELS[s]} ({result.counts[s].toLocaleString("en-PH")})
              </Link>
            ))}
          </nav>

          {result.applications.length === 0 ? (
            <EmptyState icon={FileCheck} {...EMPTY_STATES[status]} />
          ) : (
            <ul aria-label={APPLICATION_STATUS_LABELS[status]} className="space-y-4">
              {result.applications.map((app) => (
                <ApplicationCard
                  key={app.id}
                  app={app}
                  slug={org.slug}
                  canReview={canReview}
                  level={result.levels.find((l) => l.id === app.level_id)}
                  membershipYear={membershipYear}
                  today={today}
                  answers={describeAnswers(app.answers, result.fields)}
                />
              ))}
            </ul>
          )}
          {result.counts[status] > result.applications.length && (
            <p className="text-sm text-muted-foreground">
              Showing the first {result.applications.length.toLocaleString("en-PH")} of{" "}
              {result.counts[status].toLocaleString("en-PH")}.
            </p>
          )}
        </>
      )}
    </Page>
  );
}

function ApplicationCard({
  app,
  slug,
  canReview,
  level,
  membershipYear,
  today,
  answers,
}: {
  app: ApplicationRow;
  slug: string;
  canReview: boolean;
  level: { name: string; dues_centavos: number; period: "year" | "month" | "lifetime" } | undefined;
  membershipYear: MembershipYear;
  today: string;
  answers: DescribedAnswer[];
}) {
  const headingId = `application-${app.id}`;
  const firstInvoice =
    app.status === "submitted" && level
      ? firstInvoiceAmountLabel(
          firstYearDues({ duesCentavos: level.dues_centavos, period: level.period, membershipYear, joinDate: today }),
        )
      : null;
  return (
    <li aria-labelledby={headingId} className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h2 id={headingId} className="font-semibold">
            {app.applicant_name}
          </h2>
          <p className="text-sm break-all text-muted-foreground">{app.applicant_email}</p>
        </div>
        <Badge variant={app.status === "rejected" ? "destructive" : app.status === "approved" ? "default" : "secondary"}>
          {APPLICATION_STATUS_LABELS[app.status]}
        </Badge>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Level</dt>
          <dd className="font-medium">
            {level ? `${level.name} · ${formatLevelDues(level.dues_centavos, level.period)}` : "—"}
          </dd>
        </div>
        {firstInvoice && (
          <div>
            <dt className="text-muted-foreground">First invoice if approved today</dt>
            <dd>{firstInvoice}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground">Applied on</dt>
          <dd>{formatManilaDate(app.created_at)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Privacy consent</dt>
          <dd>{app.consent_at ? `Accepted ${formatManilaDate(app.consent_at)}` : "Not recorded"}</dd>
        </div>
        {app.decided_at && (
          <div>
            <dt className="text-muted-foreground">Decided on</dt>
            <dd>{formatManilaDate(app.decided_at)}</dd>
          </div>
        )}
        {answers.map((answer) => (
          <div key={answer.fieldId}>
            <dt className="text-muted-foreground">{answer.label}</dt>
            <dd className="break-words">
              {answer.file && canReview ? (
                // A route that checks the caller, then redirects to a short-lived signed link.
                <a
                  href={`/o/${slug}/applications/${app.id}/files/${answer.fieldId}`}
                  className={linkClass("primary", "inline-flex min-h-11 items-center gap-1.5 sm:min-h-0")}
                >
                  <Download aria-hidden="true" className="size-4" />
                  Download {answer.value}
                  <span className="sr-only">: {answer.label}</span>
                </a>
              ) : answer.file ? (
                `${answer.value} attached (only owners and admins can open it)`
              ) : (
                answer.value
              )}
            </dd>
          </div>
        ))}
        {app.notes && (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Reviewer note</dt>
            <dd className="break-words whitespace-pre-line">{app.notes}</dd>
          </div>
        )}
      </dl>

      {app.status === "submitted" && app.auto_approve_error && (
        <Notice tone="warning" role="none">
          <span className="font-medium">Automatic approval failed:</span> {app.auto_approve_error}
        </Notice>
      )}
      {app.status === "approved" && app.member_id && (
        <TextLink href={`/o/${slug}/members/${app.member_id}`} className="inline-block text-sm">
          View member
        </TextLink>
      )}
      {app.status === "submitted" && canReview && (
        <ReviewForm
          slug={slug}
          applicationId={app.id}
          applicantName={app.applicant_name}
          levelLabel={level ? `${level.name} · ${formatLevelDues(level.dues_centavos, level.period)}` : undefined}
          firstInvoiceLabel={firstInvoice ?? undefined}
        />
      )}
    </li>
  );
}
