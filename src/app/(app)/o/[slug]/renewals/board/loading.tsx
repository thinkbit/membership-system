import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the renewals board loads. */
export default function RenewalsBoardLoading() {
  return <PageSkeleton label="Loading the renewals board…" variant="table" rows={4} />;
}
