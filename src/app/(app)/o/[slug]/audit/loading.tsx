import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the audit log loads. */
export default function AuditLogLoading() {
  return <PageSkeleton label="Loading the audit log…" variant="table" rows={6} />;
}
