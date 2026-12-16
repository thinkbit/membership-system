import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the invoices load. */
export default function InvoicesLoading() {
  return <PageSkeleton label="Loading invoices…" variant="table" rows={5} />;
}
