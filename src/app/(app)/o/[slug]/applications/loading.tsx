import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the review queue loads. */
export default function ApplicationsLoading() {
  return <PageSkeleton label="Loading applications…" variant="cards" rows={3} />;
}
