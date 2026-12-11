import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the invoices load. */
export default function InvoicesLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Loading invoices…</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-2xl" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
      <ul className="divide-y rounded-xl border bg-card">
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i} className="space-y-2 px-4 py-3">
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-4 w-40" />
          </li>
        ))}
      </ul>
    </div>
  );
}
