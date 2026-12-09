import { Skeleton } from "@/components/ui/skeleton";

/** Loading placeholder for a single-column form page (title + fields + buttons). */
export function FormSkeleton({ label, fields = 5 }: { label: string; fields?: number }) {
  return (
    <div role="status" aria-live="polite" className="mx-auto w-full max-w-2xl space-y-6">
      <span className="sr-only">{label}</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-40" />
      </div>
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
      <div className="flex gap-2">
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-32" />
      </div>
    </div>
  );
}
