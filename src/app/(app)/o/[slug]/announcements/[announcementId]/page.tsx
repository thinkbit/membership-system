import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";

import { AnnouncementForm } from "@/app/(app)/o/[slug]/announcements/announcement-form";
import { DeleteDraftForm } from "@/app/(app)/o/[slug]/announcements/delete-draft-form";
import { EmailPreview } from "@/components/communications/email-preview";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { batchOptions, getAnnouncement, getSegmentMembers } from "@/lib/announcements";
import { describeSegment } from "@/lib/domain/announcement";
import { canManageCommunications } from "@/lib/domain/email-template";
import { formatManilaDateTime } from "@/lib/domain/outbox";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Announcement" };

/** A draft (edit, send, delete) or a sent announcement (read-only). Owners and admins only. */
export default async function AnnouncementPage({
  params,
  searchParams,
}: PageProps<"/o/[slug]/announcements/[announcementId]">) {
  const [{ slug, announcementId }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();
  if (!z.uuid().safeParse(announcementId).success) notFound();

  const [announcement, levels] = await Promise.all([getAnnouncement(org.id, announcementId), getOrgLevels(org.id)]);
  if (!announcement) notFound();
  const crumbs = [{ label: "Announcements", href: `/o/${org.slug}/announcements` }, { label: announcement.subject }];

  if (announcement.sentAt) {
    const levelNames = new Map(levels.map((level) => [level.id, level.name]));
    return (
      <Page width="content">
        <PageHeader
          breadcrumbs={crumbs}
          title={announcement.subject}
          badges={<Badge variant="secondary">Sent</Badge>}
          description="A sent announcement cannot be changed. Each recipient got their own copy with the merge fields filled in."
        />
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Sent</dt>
            <dd>{formatManilaDateTime(announcement.sentAt)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Segment</dt>
            <dd className="break-words">{describeSegment(announcement.segment, levelNames)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Recipients</dt>
            <dd>{announcement.recipientCount === null ? "—" : announcement.recipientCount.toLocaleString("en-PH")}</dd>
          </div>
        </dl>
        <EmailPreview label="Announcement as written" subject={announcement.subject} text={announcement.body} />
      </Page>
    );
  }

  const members = await getSegmentMembers(org.id);
  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={crumbs}
        title="Edit announcement"
        badges={<Badge variant="outline">Draft</Badge>}
        description="Change the text or the segment, check the number of recipients, then send."
      />
      {query.saved === "draft" && <Notice tone="success">Draft saved. Members do not see it until you send it.</Notice>}
      <AnnouncementForm
        slug={org.slug}
        announcementId={announcement.id}
        isNew={false}
        initialValues={{
          subject: announcement.subject,
          body: announcement.body,
          levelIds: announcement.segment.levelIds,
          statuses: announcement.segment.statuses,
          batch: announcement.segment.batch ?? "",
        }}
        levels={levels.map((level) => ({ id: level.id, name: level.name, active: level.active }))}
        batches={batchOptions(members)}
        members={members}
      />
      <Separator />
      <PageSection id="delete" title="Delete draft" description="Deleting cannot be undone.">
        <DeleteDraftForm slug={org.slug} announcementId={announcement.id} />
      </PageSection>
    </Page>
  );
}
