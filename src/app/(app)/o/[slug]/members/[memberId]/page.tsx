import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowRight, History, IdCard, Pencil } from "lucide-react";

import { avatarKey, IllustratedAvatar } from "@/components/brand/illustrated-avatar";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { canEditMemberStatus } from "@/lib/domain/member-edit";
import { formatManilaDateTime, type StatusHistoryEntry } from "@/lib/domain/member-history";
import { canViewMembers, formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { getOrgLevel } from "@/lib/levels";
import { getMember, getMemberStatusHistory } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";

import { LevelChip } from "../level-chip";
import { MemberStatusBadge } from "../member-status-badge";

export const metadata: Metadata = { title: "Member" };

const SAVED_MESSAGES: Record<string, string> = {
  details: "Member details saved.",
  status: "Status and dates saved. The change is in the status history below.",
};

export default async function MemberDetailPage({ params, searchParams }: PageProps<"/o/[slug]/members/[memberId]">) {
  const [{ slug, memberId }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewMembers(org.access)) forbidden();

  // Scoped to this org: a malformed id, an unknown id and another org's member all 404.
  const member = await getMember(org.id, memberId);
  if (!member) notFound();
  const [level, history] = await Promise.all([
    getOrgLevel(org.id, member.level_id),
    getMemberStatusHistory(org.id, member.id),
  ]);
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;

  const details: { label: string; value: React.ReactNode }[] = [
    { label: "Member number", value: member.member_no ?? "Not assigned yet" },
    { label: "Email", value: <span className="break-all">{member.email}</span> },
    { label: "Level", value: level ? <LevelChip name={level.name} /> : "—" },
    { label: "Status", value: <MemberStatusBadge status={member.status} explain /> },
    { label: "Joined", value: formatMemberDate(member.joined_on) },
    { label: "Expires", value: member.expires_on ? formatMemberDate(member.expires_on) : "No expiry date" },
    { label: "Batch", value: member.batch ?? "—" },
    { label: "In the directory", value: member.directory_opt_in ? "Yes (opted in)" : "No" },
    { label: "Account", value: member.profile_id ? "Linked to a sign-in account" : "Not claimed yet" },
    { label: "Privacy consent", value: formatManilaDate(member.consent_at) },
    { label: "Record created", value: formatManilaDate(member.created_at) },
  ];

  return (
    <Page width="content">
      <PageHeader
        breadcrumbs={[{ label: "Members", href: `/o/${org.slug}/members` }, { label: member.full_name }]}
        title={member.full_name}
        leading={
          <IllustratedAvatar
            seed={avatarKey({ id: member.id, email: member.email, name: member.full_name })}
            className="size-16 ring-4 ring-brand-tint sm:size-20"
          />
        }
        badges={
          <>
            {member.member_no && (
              <Badge variant="quiet" className="tabular-nums">
                {member.member_no}
              </Badge>
            )}
            <MemberStatusBadge status={member.status} />
          </>
        }
        description={org.name}
        actions={
          canEditMemberStatus(org.access) ? (
            <Button asChild>
              <Link href={`/o/${org.slug}/members/${member.id}/edit`}>
                <Pencil aria-hidden="true" />
                Edit member
              </Link>
            </Button>
          ) : undefined
        }
      />

      {saved && <Notice tone="success">{saved}</Notice>}

      <PageSection
        id="membership"
        title="Membership"
        icon={IdCard}
        iconTone="brand"
        className="rounded-xl border bg-card p-4 sm:p-6"
      >
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {details.map(({ label, value }) => (
            <div key={label} className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="text-sm">{value}</dd>
            </div>
          ))}
        </dl>
      </PageSection>

      <PageSection
        id="status-history"
        title="Status history"
        icon={History}
        iconTone="people"
        description="Every status change, newest first, with the reason and who made it."
        className="rounded-xl border bg-card p-4 sm:p-6"
      >
        {history.error ? (
          <Notice tone="error">{history.error}</Notice>
        ) : history.entries.length === 0 ? (
          <EmptyState
            icon={History}
            headingLevel="h3"
            title="No status changes yet"
            description="Changes appear here when an officer or an automatic renewal changes this member's status."
          />
        ) : (
          <StatusTimeline entries={history.entries} />
        )}
      </PageSection>
    </Page>
  );
}

function StatusTimeline({ entries }: { entries: StatusHistoryEntry[] }) {
  return (
    <ol aria-label="Status changes, newest first" className="relative space-y-6 border-l border-border pl-6">
      {entries.map((entry) => (
        <li key={entry.id} className="relative">
          <span
            aria-hidden="true"
            className="absolute top-1.5 -left-[1.9rem] size-3 rounded-full border-2 border-background bg-primary"
          />
          <p className="text-xs text-muted-foreground">
            <time dateTime={entry.changed_at}>{formatManilaDateTime(entry.changed_at)}</time>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            {entry.from_status ? (
              <>
                <span className="sr-only">From</span>
                <MemberStatusBadge status={entry.from_status} />
                <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="sr-only">to</span>
                <MemberStatusBadge status={entry.to_status} />
              </>
            ) : (
              <>
                <span>Record created as</span>
                <MemberStatusBadge status={entry.to_status} />
              </>
            )}
          </p>
          <p className="mt-1 text-sm break-words">
            <span className="text-muted-foreground">Reason: </span>
            {entry.reason ?? <span className="text-muted-foreground">none given</span>}
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">By: </span>
            {entry.actor}
          </p>
        </li>
      ))}
    </ol>
  );
}
