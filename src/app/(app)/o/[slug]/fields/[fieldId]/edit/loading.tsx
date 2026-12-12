import { PageSkeleton } from "@/components/loading/page-skeleton";

export default function EditCustomFieldLoading() {
  return <PageSkeleton label="Loading the field form…" variant="form" rows={4} />;
}
