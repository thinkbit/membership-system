import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function MembersLoading() {
  return <PageSkeleton label="Loading members…" variant="table" rows={8} withAction />;
}
