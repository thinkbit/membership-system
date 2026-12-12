import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the join form fields load. */
export default function CustomFieldsLoading() {
  return <PageSkeleton label="Loading join form fields…" variant="table" rows={4} withAction />;
}
