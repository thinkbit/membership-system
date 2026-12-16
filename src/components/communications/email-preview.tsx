import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type EmailPreviewProps = {
  subject: string;
  text: string;
  /** Lines shown above the subject, e.g. To and template. */
  meta?: { label: string; value: ReactNode }[];
  /** Accessible name of the preview region. */
  label?: string;
  className?: string;
};

/**
 * MEM-09: an email as the recipient would read it. Subject and text are plain text: React escapes
 * them, so HTML or script tags typed in a template, an announcement or a member's name show as
 * those characters and never run. Long words and addresses wrap at 375 px (no sideways scrolling).
 */
export function EmailPreview({ subject, text, meta, label = "Email preview", className }: EmailPreviewProps) {
  return (
    <section aria-label={label} className={cn("min-w-0 rounded-xl border bg-card text-sm", className)}>
      <div className="space-y-1 border-b px-4 py-3">
        {meta?.map((line) => (
          <p key={line.label} className="break-words text-muted-foreground">
            <span className="font-medium text-foreground">{line.label}:</span> {line.value}
          </p>
        ))}
        <p className="break-words">
          <span className="font-medium">Subject:</span> {subject}
        </p>
      </div>
      <div className="px-4 py-4 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</div>
    </section>
  );
}
