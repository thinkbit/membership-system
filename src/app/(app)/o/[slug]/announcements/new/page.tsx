import { randomUUID } from "node:crypto";

import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { AnnouncementForm } from "@/app/(app)/o/[slug]/announcements/announcement-form";
import { Page, PageHeader } from "@/components/page";
import { batchOptions, getSegmentMembers } from "@/lib/announcements";
import { canManageCommunications } from "@/lib/domain/email-template";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Create announcement" };

export default async function NewAnnouncementPage({ params }: PageProps<"/o/[slug]/announcements/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();

  const [levels, members] = await Promise.all([getOrgLevels(org.id), getSegmentMembers(org.id)]);

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Announcements", href: `/o/${org.slug}/announcements` }, { label: "Create announcement" }]}
        title="Create announcement"
        description="Write the announcement, pick who receives it and check the number of recipients before you send."
      />
      <AnnouncementForm
        slug={org.slug}
        // A new id per visit: submitting this form twice saves and sends one announcement, not two.
        announcementId={randomUUID()}
        isNew
        initialValues={{ subject: "", body: "", levelIds: [], statuses: [], batch: "" }}
        levels={levels.map((level) => ({ id: level.id, name: level.name, active: level.active }))}
        batches={batchOptions(members)}
        members={members}
      />
    </Page>
  );
}
