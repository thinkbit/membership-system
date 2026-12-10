import { CircleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * An error message box (MEM-04-4). Body text uses the foreground color on the page background, so
 * it passes WCAG AA contrast in light and dark mode; the red border and icon mark it as an error.
 * role="alert" makes screen readers announce it when it appears.
 */
export function FormAlert({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-md border border-destructive/60 bg-background px-3 py-2 text-sm text-foreground",
        className,
      )}
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <span>{children}</span>
    </p>
  );
}
