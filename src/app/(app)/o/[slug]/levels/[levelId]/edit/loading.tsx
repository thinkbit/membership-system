import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function EditLevelLoading() {
  return <PageSkeleton label="Loading the level…" variant="form" rows={6} />;
}
