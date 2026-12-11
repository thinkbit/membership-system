import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the member's invoices load. */
export default function MyInvoicesLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto w-full max-w-3xl space-y-6">
      <span className="sr-only">Loading your invoices…</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-full" />
      </div>
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex justify-between gap-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-6 w-24" />
          </div>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ))}
    </div>
  );
}
