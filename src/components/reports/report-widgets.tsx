import { BarChart3, CalendarCheck, ReceiptText } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { ageingTotals, isMemberFlowEmpty, type AgeingRow, type MemberFlowMonth } from "@/lib/domain/reports";

import { DuesAgeing } from "./dues-ageing";
import { MemberFlowChart } from "./member-flow-chart";
import { RetentionFormula, RetentionSummary, type RetentionFigures } from "./retention-summary";

/**
 * The three MEM-10-2 report widgets, one state each: loading (ReportSkeleton, the Suspense
 * fallback), error (Notice), empty (EmptyState) or the figures. The page loads each widget on its
 * own, so one failing or slow report never hides the others.
 */

export type WidgetResult<T> = { data: T; error: null } | { data: null; error: string };

/** Loading placeholder for one widget, announced to screen readers. */
export function ReportSkeleton({ label, variant }: { label: string; variant: "chart" | "stat" | "buckets" }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{label}</span>
      {variant === "chart" && (
        <>
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-48 w-full" />
        </>
      )}
      {variant === "stat" && (
        <>
          <Skeleton className="h-10 w-28" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-16 w-full" />
        </>
      )}
      {variant === "buckets" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      )}
    </div>
  );
}

function ReportError({ message }: { message: string }) {
  return <Notice tone="error">{message}</Notice>;
}

export function MemberFlowWidget({ result }: { result: WidgetResult<MemberFlowMonth[]> }) {
  if (result.error !== null) return <ReportError message={result.error} />;
  if (isMemberFlowEmpty(result.data)) {
    return (
      <EmptyState
        headingLevel="h3"
        icon={BarChart3}
        title="No new or lapsed members in the last 12 months"
        description="Members who join (first payment confirmed) or lapse (grace period over) show up here by month."
      />
    );
  }
  return <MemberFlowChart rows={result.data} />;
}

export function RetentionWidget({ result }: { result: WidgetResult<RetentionFigures> }) {
  if (result.error !== null) return <ReportError message={result.error} />;
  if (result.data.due === 0) {
    return (
      <EmptyState
        headingLevel="h3"
        icon={CalendarCheck}
        title="No renewals were due in the last 12 months"
        description="The retention rate appears once a member's membership period has ended."
      >
        <div className="mt-4 text-left">
          <RetentionFormula from={result.data.from} to={result.data.to} />
        </div>
      </EmptyState>
    );
  }
  return <RetentionSummary figures={result.data} />;
}

export function DuesAgeingWidget({ result }: { result: WidgetResult<AgeingRow[]> }) {
  if (result.error !== null) return <ReportError message={result.error} />;
  if (ageingTotals(result.data).invoiceCount === 0) {
    return (
      <EmptyState
        headingLevel="h3"
        icon={ReceiptText}
        title="No overdue invoices"
        description="Unpaid invoices past their due date are grouped here by how many days they are overdue."
      />
    );
  }
  return <DuesAgeing rows={result.data} />;
}
