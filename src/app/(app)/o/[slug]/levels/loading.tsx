import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the levels list loads. */
export default function LevelsLoading() {
  return <PageSkeleton label="Loading membership levels…" variant="table" rows={4} withAction />;
}
