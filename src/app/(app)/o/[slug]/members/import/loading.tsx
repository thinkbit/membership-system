import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function ImportMembersLoading() {
  return <PageSkeleton label="Loading import…" variant="form" rows={2} />;
}
