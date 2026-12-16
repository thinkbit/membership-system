import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while announcements load. */
export default function AnnouncementsLoading() {
  return <PageSkeleton label="Loading announcements…" variant="table" rows={4} withAction />;
}
