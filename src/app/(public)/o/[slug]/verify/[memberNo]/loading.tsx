import { Skeleton } from "@/components/ui/skeleton";

export default function VerifyLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-xl space-y-6">
      <span className="sr-only">Checking membership…</span>
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="space-y-4 rounded-xl border p-6">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-6 w-20" />
      </div>
    </div>
  );
}
