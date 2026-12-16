import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the payments queue loads. */
export default function PaymentsLoading() {
  return <PageSkeleton label="Loading payments…" variant="cards" rows={2} withAction />;
}
