import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the join form fields load. */
export default function CustomFieldsLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Loading join form fields…</span>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-36" />
          <Skeleton className="h-9 w-28" />
        </div>
      </div>
      <Skeleton className="h-12 w-full" />
      <div className="space-y-px overflow-hidden rounded-xl border bg-card">
        <Skeleton className="h-10 rounded-none" />
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <Skeleton className="h-5 flex-1" />
            <Skeleton className="hidden h-5 w-24 sm:block" />
            <Skeleton className="hidden h-5 w-32 md:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
