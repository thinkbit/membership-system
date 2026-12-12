import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the member's invoices load. */
export default function MyInvoicesLoading() {
  return <PageSkeleton label="Loading your invoices…" variant="cards" width="content" rows={2} />;
}
