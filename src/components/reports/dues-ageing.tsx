import { Amount } from "@/components/dues/amount";
import { AGEING_BUCKET_LABELS, ageingTotals, type AgeingRow } from "@/lib/domain/reports";

const invoices = (count: number) => `${count.toLocaleString("en-PH")} ${count === 1 ? "invoice" : "invoices"}`;

/** Overdue open invoices in three buckets with ₱ totals, plus the overall total. */
export function DuesAgeing({ rows }: { rows: readonly AgeingRow[] }) {
  const total = ageingTotals(rows);
  return (
    <div className="space-y-3">
      <dl className="grid gap-3 sm:grid-cols-3">
        {rows.map((row) => (
          <div key={row.bucket} className="rounded-xl border bg-card p-4" data-bucket={row.bucket}>
            <dt className="text-sm text-muted-foreground">{AGEING_BUCKET_LABELS[row.bucket]}</dt>
            <dd className="mt-1 text-2xl font-bold tracking-tight">
              <Amount centavos={row.totalCentavos} />
            </dd>
            <dd className="text-sm text-muted-foreground">{invoices(row.invoiceCount)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        Total overdue: <Amount centavos={total.totalCentavos} className="font-medium text-foreground" /> in{" "}
        {invoices(total.invoiceCount)}. Days are counted from the due date to the report date (Manila time); invoices due on that day
        are not overdue yet.
      </p>
    </div>
  );
}
