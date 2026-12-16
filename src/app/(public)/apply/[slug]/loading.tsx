import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the join page loads. */
export default function JoinLoading() {
  return <PageSkeleton label="Loading membership levels…" variant="cards" rows={2} />;
}
