import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the outbox loads. */
export default function OutboxLoading() {
  return <PageSkeleton label="Loading the outbox…" variant="table" rows={6} />;
}
