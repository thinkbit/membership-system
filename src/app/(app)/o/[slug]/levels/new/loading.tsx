import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function NewLevelLoading() {
  return <PageSkeleton label="Loading the level form…" variant="form" rows={6} />;
}
