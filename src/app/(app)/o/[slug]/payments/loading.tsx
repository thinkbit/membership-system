import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the payments queue loads. */
export default function PaymentsLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Loading payments…</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-2xl" />
      </div>
      <ul className="space-y-4">
        {Array.from({ length: 2 }, (_, i) => (
          <li key={i} className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6 md:grid-cols-[16rem_1fr]">
            <Skeleton className="h-40 w-full rounded-lg" />
            <div className="space-y-3">
              <Skeleton className="h-5 w-56" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-9 w-48" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
