import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Megaphone, NotebookPen, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAnnouncements, SENT_LOG_LIMIT, type Announcement } from "@/lib/announcements";
import { describeSegment, recipientLabel } from "@/lib/domain/announcement";
import { canManageCommunications } from "@/lib/domain/email-template";
import { formatManilaDateTime } from "@/lib/domain/outbox";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Announcements" };

function savedMessage(saved: unknown, count: unknown): string | null {
  if (saved === "deleted") return "Draft deleted.";
  if (saved === "sent") {
    const n = typeof count === "string" && /^\d{1,7}$/.test(count) ? Number(count) : null;
    return n === null
      ? "Announcement sent. It is queued in the outbox (simulated)."
      : `Announcement sent to ${recipientLabel(n).toLowerCase()}. ${n === 1 ? "The email is" : "The emails are"} queued in the outbox (simulated).`;
  }
  return null;
}

/**
 * Announcements (MEM-09-2): drafts and the sent log (date, subject, segment, recipients).
 * Owners and admins only; everyone else gets 403. loading.tsx and error.tsx cover the rest.
 */
export default async function AnnouncementsPage({ params, searchParams }: PageProps<"/o/[slug]/announcements">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();

  const [{ drafts, sent }, levels] = await Promise.all([getAnnouncements(org.id), getOrgLevels(org.id)]);
  const levelNames = new Map(levels.map((level) => [level.id, level.name]));
  const saved = savedMessage(query.saved, query.count);
  const base = `/o/${org.slug}/announcements`;

  return (
    <Page>
      <PageHeader
        title="Announcements"
        description="Write to a group of members picked by level, status and batch. Each recipient gets one email in the outbox (simulated) and sees the announcement in their portal."
        actions={
          <Button asChild>
            <Link href={`${base}/new`}>
              <Plus aria-hidden="true" />
              Create announcement
            </Link>
          </Button>
        }
      />
      {saved && <Notice tone="success">{saved}</Notice>}

      <PageSection id="drafts" title="Drafts" description="Not sent yet. Members never see drafts.">
        {drafts.length === 0 ? (
          <EmptyState
            icon={NotebookPen}
            headingLevel="h3"
            title="No drafts"
            description="Saved drafts appear here until you send them."
          />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {drafts.map((draft) => (
              <li key={draft.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                <span className="min-w-0">
                  <TextLink href={`${base}/${draft.id}`} className="break-words">
                    {draft.subject}
                  </TextLink>
                  <span className="block break-words text-muted-foreground">{describeSegment(draft.segment, levelNames)}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">Created {formatManilaDateTime(draft.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </PageSection>

      <PageSection id="sent" title="Sent log" description={`The last ${SENT_LOG_LIMIT} announcements sent, newest first.`}>
        {sent.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            headingLevel="h3"
            title="No announcements sent yet"
            description="When you send an announcement, it is listed here with its date, segment and number of recipients."
          />
        ) : (
          <SentLog sent={sent} levelNames={levelNames} base={base} />
        )}
      </PageSection>
    </Page>
  );
}

function recipients(a: Announcement): string {
  return a.recipientCount === null ? "—" : a.recipientCount.toLocaleString("en-PH");
}

/** Cards on phones, a table from md up. */
function SentLog({ sent, levelNames, base }: { sent: Announcement[]; levelNames: Map<string, string>; base: string }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden" aria-label="Sent announcements">
        {sent.map((a) => (
          <li key={a.id} className="space-y-1 px-4 py-3 text-sm">
            <TextLink href={`${base}/${a.id}`} className="block break-words">
              {a.subject}
            </TextLink>
            <p className="text-muted-foreground">Sent {formatManilaDateTime(a.sentAt)}</p>
            <p className="break-words text-muted-foreground">{describeSegment(a.segment, levelNames)}</p>
            <p>Recipients: {recipients(a)}</p>
          </li>
        ))}
      </ul>
      <Table label="Sent announcements" containerClassName="hidden md:block">
        <TableCaption>Sent announcements, newest first</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Sent</TableHead>
            <TableHead>Subject</TableHead>
            <TableHead>Segment</TableHead>
            <TableHead className="text-right">Recipients</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sent.map((a) => (
            <TableRow key={a.id} className="align-top">
              <TableHead scope="row" className="font-normal whitespace-nowrap">
                {formatManilaDateTime(a.sentAt)}
              </TableHead>
              <TableCell className="whitespace-normal break-words">
                <TextLink href={`${base}/${a.id}`}>{a.subject}</TextLink>
              </TableCell>
              <TableCell className="whitespace-normal break-words">{describeSegment(a.segment, levelNames)}</TableCell>
              <TableCell className="text-right tabular-nums">{recipients(a)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
