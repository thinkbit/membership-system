import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the renewals overview loads. */
export default function RenewalsLoading() {
  return <PageSkeleton label="Loading renewals…" variant="table" rows={4} withAction />;
}
