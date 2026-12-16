import { PageSkeleton } from "@/components/loading/page-skeleton";

/** Shown while the email templates load. */
export default function TemplatesLoading() {
  return <PageSkeleton label="Loading email templates…" variant="table" rows={4} withAction />;
}
