import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the 2FA status loads. */
export default function MfaLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-4 rounded-xl border bg-card p-6">
      <span className="sr-only">Loading two-step verification…</span>
      <Skeleton className="mx-auto h-6 w-56" />
      <Skeleton className="mx-auto h-4 w-72 max-w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}
