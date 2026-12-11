import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the payments report loads. */
export default function PaymentsReportLoading() {
  return <PageSkeleton label="Loading the payments report…" variant="table" rows={5} withAction />;
}
