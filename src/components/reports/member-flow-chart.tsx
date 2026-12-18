import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  chartScale,
  formatMonthLong,
  formatMonthShort,
  memberFlowNotes,
  type MemberFlowMonth,
} from "@/lib/domain/reports";
import { cn } from "@/lib/utils";

/*
 * Lapsed bars are striped and outlined (MEM-10-4), so the two series differ by pattern as well as
 * colour (and always by position: new left, lapsed right). The stripes use the theme tokens.
 */
const LAPSED_PATTERN =
  "bg-chart-quiet bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--background)_3px_5px)] ring-1 ring-inset ring-foreground/50";

const SERIES = [
  { key: "newMembers", label: "New members", bar: "bg-chart-1", pattern: "solid" },
  { key: "lapsedMembers", label: "Lapsed members", bar: LAPSED_PATTERN, pattern: "striped" },
] as const;

const n = (value: number) => value.toLocaleString("en-PH");

/** One sentence for screen readers that sums the chart up; the table below has every number. */
export function memberFlowSummary(rows: readonly MemberFlowMonth[]): string {
  if (rows.length === 0) return "No months to show.";
  const totalNew = rows.reduce((s, r) => s + r.newMembers, 0);
  const totalLapsed = rows.reduce((s, r) => s + r.lapsedMembers, 0);
  return `Bar chart of new and lapsed members per month, ${formatMonthLong(rows[0].month)} to ${formatMonthLong(
    rows[rows.length - 1].month,
  )}: ${n(totalNew)} new and ${n(totalLapsed)} lapsed in total. The table below lists every month.`;
}

/**
 * Grouped bar chart (HTML/CSS, no chart library) of new vs lapsed members per Manila month.
 * The bars are hidden from screen readers behind a one-sentence summary; the same numbers are in
 * a table under "Show the numbers as a table", so nothing depends on colour or on seeing the bars.
 */
export function MemberFlowChart({ rows }: { rows: readonly MemberFlowMonth[] }) {
  const max = Math.max(0, ...rows.map((r) => Math.max(r.newMembers, r.lapsedMembers)));
  const { top, ticks } = chartScale(max);
  const notes = memberFlowNotes(rows);

  return (
    <figure className="space-y-4" aria-labelledby="member-flow-caption">
      <figcaption id="member-flow-caption" className="sr-only">
        New and lapsed members per month, last {rows.length} months (Manila time)
      </figcaption>

      <div className="flex flex-col gap-1 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span aria-hidden="true" className={cn("inline-block size-3.5 rounded-sm", s.bar)} />
              {s.label} ({s.pattern === "solid" ? "solid bars, left" : "striped bars, right"})
            </li>
          ))}
        </ul>
        {rows.length > 0 && (
          <p>
            {formatMonthLong(rows[0].month)} – {formatMonthLong(rows[rows.length - 1].month)}
          </p>
        )}
      </div>

      <div role="img" aria-label={memberFlowSummary(rows)} className="flex gap-2">
        {/* Value axis */}
        <div
          aria-hidden="true"
          className="relative h-48 w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
        >
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>

        <div aria-hidden="true" className="min-w-0 flex-1">
          <div className="relative h-48 border-b border-border">
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-dashed border-border/70"
                style={{ bottom: `${(t / top) * 100}%` }}
              />
            ))}
            <div className="absolute inset-0 flex items-end">
              {rows.map((r) => (
                <div
                  key={r.month}
                  className="flex h-full flex-1 items-end justify-center gap-0.5 px-0.5 sm:gap-1 sm:px-1"
                  title={`${formatMonthLong(r.month)}: ${n(r.newMembers)} new, ${n(r.lapsedMembers)} lapsed`}
                  data-month={r.month}
                >
                  {SERIES.map((s) => {
                    const value = r[s.key];
                    return (
                      <div key={s.key} className="relative flex h-full w-full max-w-4 flex-col justify-end">
                        {value > 0 && (
                          <span
                            className="absolute inset-x-0 hidden text-center text-[10px] leading-none text-muted-foreground tabular-nums sm:block"
                            style={{ bottom: `calc(${(value / top) * 100}% + 2px)` }}
                          >
                            {value}
                          </span>
                        )}
                        <div
                          className={cn("w-full rounded-t-sm", s.bar)}
                          style={{ height: value > 0 ? `max(2px, ${(value / top) * 100}%)` : 0 }}
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="flex pt-1 text-[10px] text-muted-foreground sm:text-xs">
            {rows.map((r) => (
              <span key={r.month} className="flex-1 truncate text-center">
                {formatMonthShort(r.month)}
              </span>
            ))}
          </div>
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted-foreground" aria-label="About these numbers">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      <details className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-0">
          Show the numbers as a table
        </summary>
        <Table label="New and lapsed members per month" containerClassName="mt-3">
          <TableCaption>New and lapsed members per month (Manila time)</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">New members</TableHead>
              <TableHead className="text-right">Lapsed members</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.month}>
                <TableHead scope="row">{formatMonthLong(r.month)}</TableHead>
                <TableCell className="text-right tabular-nums">{n(r.newMembers)}</TableCell>
                <TableCell className="text-right tabular-nums">{n(r.lapsedMembers)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </figure>
  );
}
