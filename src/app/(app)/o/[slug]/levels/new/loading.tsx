import { FormSkeleton } from "@/components/loading/form-skeleton";

export default function NewLevelLoading() {
  return <FormSkeleton label="Loading the level form…" fields={6} />;
}
