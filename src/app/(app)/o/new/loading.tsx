import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function NewOrganizationLoading() {
  return <PageSkeleton label="Loading…" variant="form" width="narrow" rows={2} />;
}
