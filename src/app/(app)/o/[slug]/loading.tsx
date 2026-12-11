import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while any org page (dashboard, levels, setup, settings) loads. */
export default function OrgLoading() {
  return <PageSkeleton label="Loading…" variant="detail" />;
}
