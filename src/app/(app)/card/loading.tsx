import { Skeleton } from "@/components/ui/skeleton";

export default function CardLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-8">
      <span className="sr-only">Loading your membership card…</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="aspect-[856/540] w-full max-w-xl rounded-2xl" />
        <Skeleton className="h-9 w-40" />
      </div>
    </div>
  );
}
