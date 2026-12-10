import { FormSkeleton } from "@/components/loading/form-skeleton";

export default function EditCustomFieldLoading() {
  return <FormSkeleton label="Loading the field form…" fields={4} />;
}
