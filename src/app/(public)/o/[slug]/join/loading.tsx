import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the join form loads. */
export default function JoinFormLoading() {
  return <PageSkeleton label="Loading the join form…" variant="form" rows={5} />;
}
