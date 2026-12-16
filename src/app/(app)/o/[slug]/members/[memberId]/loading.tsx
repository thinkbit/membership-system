import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function MemberLoading() {
  return <PageSkeleton label="Loading member…" variant="detail" width="content" withAction />;
}
