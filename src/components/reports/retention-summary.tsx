import { formatShortDate } from "@/lib/domain/dashboard";
import { formatPercent, retentionNote, retentionRate } from "@/lib/domain/reports";

export type RetentionFigures = { from: string; to: string; due: number; renewed: number };

const n = (value: number) => value.toLocaleString("en-PH");

/** The formula, in words, shown under the rate (and on the empty state). */
export function RetentionFormula({ from, to }: { from: string; to: string }) {
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>
        <span className="font-medium text-foreground">
          Retention rate = members who renewed ÷ members due to renew.
        </span>
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <span className="font-medium text-foreground">Due to renew:</span> members whose membership ended between{" "}
          {formatShortDate(from)} and {formatShortDate(to)} (the last 12 months, Manila time). Lifetime members never
          renew.
        </li>
        <li>
          <span className="font-medium text-foreground">Renewed:</span> the invoice for the next period was paid or
          waived: early, on time, during the grace period or after lapsing.
        </li>
        <li>Members still in their grace period count as not renewed yet.</li>
      </ul>
    </div>
  );
}

/** Retention rate with its counts. Call only when `due` > 0 (otherwise show the empty state). */
export function RetentionSummary({ figures }: { figures: RetentionFigures }) {
  const rate = retentionRate(figures.renewed, figures.due);
  const note = retentionNote(figures.renewed, figures.due);
  return (
    <div className="space-y-4">
      <div>
        <p className="text-5xl font-bold tracking-tight tabular-nums">{rate === null ? "—" : formatPercent(rate)}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {n(figures.renewed)} of {n(figures.due)} {figures.due === 1 ? "member" : "members"} due to renew did renew
        </p>
      </div>
      {note && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="retention-note">
          {note}
        </p>
      )}
      <RetentionFormula from={figures.from} to={figures.to} />
    </div>
  );
}
