import { Page, type PageWidth } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading placeholder for a whole page (UI.md "Loading"). Use it in every loading.tsx with the
 * variant that matches the page body, so the layout does not jump when the page arrives:
 *   table  - a list page with a data table
 *   cards  - a queue or list of cards (payments, applications, invoices)
 *   form   - a single-column form
 *   detail - a record or summary page (title, a large card, a smaller card)
 *   stats  - a dashboard with KPI tiles
 * The label is read out by screen readers ("Loading members…").
 */
type Variant = "table" | "cards" | "form" | "detail" | "stats";

export function PageSkeleton({
  label,
  variant,
  width,
  rows = 4,
  withAction = false,
}: {
  label: string;
  variant: Variant;
  width?: PageWidth;
  /** Rows, cards or fields to draw. */
  rows?: number;
  /** Draw a primary-action button next to the title. */
  withAction?: boolean;
}) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <Page width={width ?? (variant === "form" ? "form" : "full")}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-8 w-56 max-w-full" />
            <Skeleton className="h-4 w-full max-w-xl" />
          </div>
          {withAction && <Skeleton className="h-9 w-full sm:w-36" />}
        </div>
        {variant === "table" && <TableBody rows={rows} />}
        {variant === "cards" && <CardsBody rows={rows} />}
        {variant === "form" && <FormBody rows={rows} />}
        {variant === "detail" && <DetailBody />}
        {variant === "stats" && <StatsBody />}
      </Page>
    </div>
  );
}

function TableBody({ rows }: { rows: number }) {
  return (
    <div className="space-y-px overflow-hidden rounded-xl border bg-card">
      <Skeleton className="h-10 rounded-none" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3">
          <Skeleton className="h-5 flex-1" />
          <Skeleton className="h-5 w-20" />
          <Skeleton className="hidden h-5 w-24 md:block" />
          <Skeleton className="hidden h-5 w-16 sm:block" />
        </div>
      ))}
    </div>
  );
}

function CardsBody({ rows }: { rows: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex justify-between gap-4">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-6 w-24" />
          </div>
          <Skeleton className="h-4 w-full max-w-md" />
          <Skeleton className="h-9 w-40" />
        </div>
      ))}
    </div>
  );
}

function FormBody({ rows }: { rows: number }) {
  return (
    <div className="space-y-6">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
      <div className="flex gap-2">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="h-9 w-24" />
      </div>
    </div>
  );
}

function DetailBody() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-64 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

function StatsBody() {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
