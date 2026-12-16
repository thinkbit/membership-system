import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the member's announcements load. */
export default function MyAnnouncementsLoading() {
  return <PageSkeleton label="Loading your announcements…" variant="cards" width="content" rows={2} />;
}
