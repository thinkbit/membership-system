import type { Metadata } from "next";
import { Megaphone } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";
import { getMyAnnouncements, MY_ANNOUNCEMENTS_LIMIT } from "@/lib/announcements";
import { formatManilaDateTime } from "@/lib/domain/outbox";

export const metadata: Metadata = { title: "Announcements" };

/**
 * Member portal (MEM-09-2): announcements the signed-in member received, newest first, as written
 * for them (merge fields filled in). Drafts and announcements for other segments never show.
 * loading.tsx and error.tsx cover the other states.
 */
export default async function MyAnnouncementsPage() {
  const announcements = await getMyAnnouncements();

  return (
    <Page width="content">
      <PageHeader title="Announcements" description="News from your organizations, newest first." />
      {announcements.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No announcements yet"
          description="When your organization sends you an announcement, it appears here."
        />
      ) : (
        <ul className="space-y-4">
          {announcements.map((a) => {
            const headingId = `announcement-${a.announcementId}`;
            return (
              <li key={a.announcementId} aria-labelledby={headingId} className="space-y-2 rounded-xl border bg-card p-4 text-sm">
                <h2 id={headingId} className="text-base font-semibold break-words">
                  {a.subject}
                </h2>
                <p className="text-muted-foreground">
                  {a.orgName} · {formatManilaDateTime(a.sentAt)}
                </p>
                <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{a.text}</p>
              </li>
            );
          })}
        </ul>
      )}
      {announcements.length >= MY_ANNOUNCEMENTS_LIMIT && (
        <p className="text-sm text-muted-foreground">Showing the latest {MY_ANNOUNCEMENTS_LIMIT} announcements.</p>
      )}
    </Page>
  );
}
