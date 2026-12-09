import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the review queue loads. */
export default function ApplicationsLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Loading applications…</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="flex gap-2">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-7 w-32 rounded-full" />
        ))}
      </div>
      <ul className="space-y-4">
        {Array.from({ length: 3 }, (_, i) => (
          <li key={i} className="space-y-3 rounded-xl border bg-card p-6">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-16 w-full" />
          </li>
        ))}
      </ul>
    </div>
  );
}
