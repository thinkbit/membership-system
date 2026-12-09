import { FormSkeleton } from "@/components/loading/form-skeleton";

export default function EditLevelLoading() {
  return <FormSkeleton label="Loading the level…" fields={6} />;
}
