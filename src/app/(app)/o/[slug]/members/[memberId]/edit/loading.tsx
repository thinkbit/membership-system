import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function EditMemberLoading() {
  return <PageSkeleton label="Loading member…" variant="form" rows={6} />;
}
