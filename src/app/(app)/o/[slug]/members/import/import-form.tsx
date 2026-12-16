"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";

import { importMembersCsv, type ImportFormState } from "@/app/(app)/o/[slug]/members/actions";
import { FieldHint, FormActions, FormError } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ImportReport } from "@/lib/domain/member-import";

export function ImportForm({ slug, membersHref, hasLevels }: { slug: string; membersHref: string; hasLevels: boolean }) {
  const [state, formAction, pending] = useActionState<ImportFormState, FormData>(importMembersCsv.bind(null, slug), {});
  const resultRef = useRef<HTMLDivElement>(null);

  // Move focus to the result so keyboard and screen reader users land on the report.
  useEffect(() => {
    if (state.report || state.error) resultRef.current?.focus();
  }, [state]);

  return (
    <div className="space-y-6">
      {!hasLevels && (
        <Notice tone="warning">
          This organization has no active levels yet. Create a level first: every imported member needs one.
        </Notice>
      )}

      <form action={formAction} className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="file">CSV file</Label>
          <Input id="file" name="file" type="file" accept=".csv,text/csv" required aria-describedby="file-hint" className="h-auto py-2" />
          <FieldHint id="file-hint">Save your spreadsheet as “CSV UTF-8”. At most 1 MB.</FieldHint>
        </div>
        <FormActions>
          <Button type="submit" disabled={pending}>
            {pending ? "Importing…" : "Import members"}
          </Button>
          <Button asChild variant="outline">
            <Link href={membersHref}>Cancel</Link>
          </Button>
        </FormActions>
      </form>

      <div ref={resultRef} tabIndex={-1} className="space-y-4 outline-none" aria-live="polite">
        {state.error && (
          <FormError message={state.fileName ? `${state.fileName}: ${state.error}` : state.error} />
        )}
        {state.report && <ImportReportView report={state.report} fileName={state.fileName} membersHref={membersHref} />}
      </div>
    </div>
  );
}

function ImportReportView({ report, fileName, membersHref }: { report: ImportReport; fileName?: string; membersHref: string }) {
  const problems = report.errors + report.duplicates;
  const tone = report.imported === 0 ? "error" : problems > 0 ? "warning" : "success";
  const plural = (n: number, word: string) => `${n.toLocaleString("en-PH")} ${word}${n === 1 ? "" : "s"}`;

  return (
    <section aria-labelledby="import-report-title" className="space-y-4">
      <Notice tone={tone} role="status" title={<span id="import-report-title">Import report{fileName ? ` for ${fileName}` : ""}</span>}>
        {plural(report.imported, "member")} imported out of {plural(report.totalRows, "row")}.{" "}
        {report.duplicates > 0 && `${plural(report.duplicates, "duplicate")} skipped. `}
        {report.errors > 0 && `${plural(report.errors, "row")} with errors skipped. `}
        {report.imported > 0 && (
          <Link href={membersHref} className="underline underline-offset-4">
            See the members table
          </Link>
        )}
      </Notice>

      {report.ignoredColumns.length > 0 && (
        <Notice tone="info" role="none">
          These columns were ignored: {report.ignoredColumns.join(", ")}.
        </Notice>
      )}

      {report.lines.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Rows not imported</h3>
          <p className="text-xs text-muted-foreground">Row numbers match your spreadsheet: the header is row 1. Fix these rows and import the file again; rows already imported are skipped as duplicates.</p>
          {/* Scrolls when long, so it is focusable for keyboard users (axe scrollable-region-focusable). */}
          <ul
            className="max-h-96 space-y-2 overflow-y-auto rounded-xl border bg-card p-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            aria-label="Rows not imported"
            tabIndex={0}
          >
            {report.lines.map((line, i) => (
              <li key={`${line.row}-${i}`} className="flex items-start gap-2">
                {/* The kind is a text label (not colour alone); read as "Error: Row 4: The email is missing." */}
                <Badge variant={line.kind === "error" ? "destructive" : "outline"} className="mt-0.5">
                  {line.kind === "error" ? "Error" : "Duplicate"}
                  <span className="sr-only">: </span>
                </Badge>
                <span className="min-w-0 break-words">{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
