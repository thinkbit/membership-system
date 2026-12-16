import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { canEditMemberDetails, canEditMemberStatus } from "@/lib/domain/member-edit";
import { MEMBER_STATUS_LABELS, nextStatuses } from "@/lib/domain/member-status";
import { getOrgLevels } from "@/lib/levels";
import { getMember } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";

import { MemberDetailsForm, MemberStatusForm } from "./member-forms";

export const metadata: Metadata = { title: "Edit member" };

export default async function EditMemberPage({ params }: PageProps<"/o/[slug]/members/[memberId]/edit">) {
  const { slug, memberId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  // Owners and admins edit everything; treasurers only status and dates; nobody else edits.
  if (!canEditMemberStatus(org.access)) forbidden();

  const member = await getMember(org.id, memberId);
  if (!member) notFound();
  const editDetails = canEditMemberDetails(org.access);
  // getOrgLevels throws when the levels cannot be read: error.tsx shows "Try again".
  const levels = editDetails ? await getOrgLevels(org.id) : [];
  const levelOptions = levels
    .filter((l) => l.active || l.id === member.level_id)
    .map((l) => ({ id: l.id, name: l.active ? l.name : `${l.name} (archived)` }));

  const memberPath = `/o/${org.slug}/members/${member.id}`;
  const statusOptions = [member.status, ...nextStatuses(member.status)].map((s) => ({
    value: s,
    label: s === member.status ? `${MEMBER_STATUS_LABELS[s]} (current)` : MEMBER_STATUS_LABELS[s],
  }));

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[
          { label: "Members", href: `/o/${org.slug}/members` },
          { label: member.full_name, href: memberPath },
          { label: "Edit" },
        ]}
        title={`Edit ${member.full_name}`}
        description={
          editDetails
            ? "Change the member's details, or their status and membership dates."
            : "As treasurer you can change the member's status and membership dates."
        }
      />

      {editDetails ? (
        <PageSection id="member-details" title="Details" description="Name, email, level and batch.">
          <MemberDetailsForm
            slug={org.slug}
            memberId={member.id}
            cancelHref={memberPath}
            levels={levelOptions}
            initialValues={{
              full_name: member.full_name,
              email: member.email,
              level_id: member.level_id,
              batch: member.batch ?? "",
            }}
            accountLinked={Boolean(member.profile_id)}
          />
        </PageSection>
      ) : (
        <Notice tone="info" role="none">
          Only owners and admins can change the name, email, level or batch.
        </Notice>
      )}

      <PageSection
        id="status-and-dates"
        title="Status and dates"
        description="Status changes follow the membership lifecycle and are kept in the status history with your reason."
      >
        <MemberStatusForm
          slug={org.slug}
          memberId={member.id}
          cancelHref={memberPath}
          statusOptions={statusOptions}
          initialValues={{
            status: member.status,
            reason: "",
            joined_on: member.joined_on ?? "",
            expires_on: member.expires_on ?? "",
          }}
        />
      </PageSection>
    </Page>
  );
}
