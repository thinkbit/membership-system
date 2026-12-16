import type { LucideIcon } from "lucide-react";
import { Inbox } from "lucide-react";

import { cn } from "@/lib/utils";

type EmptyStateProps = {
  title: string;
  description?: React.ReactNode;
  icon?: LucideIcon;
  action?: React.ReactNode;
  headingLevel?: "h1" | "h2" | "h3";
  /** "error" tints the icon red; used by RouteError and not-found pages. */
  tone?: "default" | "error";
  className?: string;
  children?: React.ReactNode;
};

/**
 * Use for empty lists, "no results", not-found and not-yet-built screens (UI.md "Empty states").
 * Give it a title that says what is missing, a description that says what to do next, and the
 * page's primary action when the user can fix it.
 */
export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  headingLevel: Heading = "h2",
  tone = "default",
  className,
  children,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-lg flex-col items-center rounded-xl border border-dashed bg-card px-6 py-12 text-center",
        className,
      )}
    >
      <div
        className={cn(
          "mb-4 flex size-12 items-center justify-center rounded-full",
          tone === "error" ? "bg-destructive/10 text-destructive" : "bg-accent text-brand",
        )}
      >
        <Icon aria-hidden="true" className="size-6" />
      </div>
      <Heading className="text-lg font-semibold">{title}</Heading>
      {description && <p className="mt-2 text-sm text-muted-foreground">{description}</p>}
      {children}
      {action && <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row">{action}</div>}
    </div>
  );
}
