import { FormSkeleton } from "@/components/loading/form-skeleton";

export default function NewCustomFieldLoading() {
  return <FormSkeleton label="Loading the field form…" fields={4} />;
}
