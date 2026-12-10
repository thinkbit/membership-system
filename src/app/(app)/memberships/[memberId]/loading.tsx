import { Skeleton } from "@/components/ui/skeleton";

export default function MembershipLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto w-full max-w-3xl space-y-6">
      <span className="sr-only">Loading your membership…</span>
      <Skeleton className="h-8 w-28" />
      <div className="space-y-2">
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
