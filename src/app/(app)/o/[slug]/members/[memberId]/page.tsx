import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { canViewMembers, formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { getOrgLevel } from "@/lib/levels";
import { getMember } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";

import { MemberStatusBadge } from "../member-status-badge";

export const metadata: Metadata = { title: "Member" };

export default async function MemberDetailPage({ params }: PageProps<"/o/[slug]/members/[memberId]">) {
  const { slug, memberId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewMembers(org.access)) forbidden();

  // Scoped to this org: a malformed id, an unknown id and another org's member all 404.
  const member = await getMember(org.id, memberId);
  if (!member) notFound();
  const level = await getOrgLevel(org.id, member.level_id);

  const details: { label: string; value: React.ReactNode }[] = [
    { label: "Member number", value: member.member_no ?? "Not assigned yet" },
    { label: "Email", value: <span className="break-all">{member.email}</span> },
    { label: "Level", value: level?.name ?? "—" },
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
        badges={
          <>
            {member.member_no && <Badge variant="outline">{member.member_no}</Badge>}
            <MemberStatusBadge status={member.status} />
          </>
        }
        description={org.name}
      />

      <PageSection id="membership" title="Membership" className="rounded-xl border bg-card p-4 sm:p-6">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {details.map(({ label, value }) => (
            <div key={label} className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="text-sm">{value}</dd>
            </div>
          ))}
        </dl>
      </PageSection>
    </Page>
  );
}
