import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * List building blocks (UI.md "Lists"): the search/filter bar above a list and the pager below it.
 * Lists themselves are a <Table> (rows with columns) or a <ul> of cards; both use <EmptyState>
 * when nothing matches.
 */

type FilterBarProps = {
  /** The page's own path: the form is a GET to it, so a search is a link that can be shared. */
  action: string;
  /** Accessible name of the search landmark, e.g. "Search and filter members". */
  label: string;
  /** Link that clears every filter; shown only when filters are applied. */
  clearHref?: string | null;
  /** Grid columns from lg up; the default fits one wide search box, two selects and the buttons. */
  columnsClassName?: string;
  className?: string;
  children: ReactNode;
};

/** Search and filter form in a card. Fields go in as children; "Search" and "Clear" come last. */
export function FilterBar({ action, label, clearHref, columnsClassName, className, children }: FilterBarProps) {
  return (
    <Form
      action={action}
      role="search"
      aria-label={label}
      className={cn(
        "grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2",
        columnsClassName ?? "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]",
        className,
      )}
    >
      {children}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1">
        <Button type="submit" className="h-11 flex-1 sm:h-9 lg:flex-none">
          <Search aria-hidden="true" />
          Search
        </Button>
        {clearHref && (
          <Button asChild variant="ghost" className="h-11 sm:h-9">
            <Link href={clearHref}>Clear</Link>
          </Button>
        )}
      </div>
    </Form>
  );
}

type PaginationProps = {
  /** Link to the previous page, or null on the first page. */
  previousHref: string | null;
  /** Link to the next page, or null on the last page. */
  nextHref: string | null;
  /** Where the user is, e.g. "Page 2 of 7". */
  status: ReactNode;
  previousLabel?: string;
  nextLabel?: string;
  label?: string;
};

/** Previous / status / next row under a list. Disabled buttons keep their place on the first and last page. */
export function Pagination({
  previousHref,
  nextHref,
  status,
  previousLabel = "Previous",
  nextLabel = "Next",
  label = "Pagination",
}: PaginationProps) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2">
      <PageLink href={previousHref} label={previousLabel === "Previous" ? "Previous page" : undefined}>
        <ChevronLeft aria-hidden="true" />
        {previousLabel}
      </PageLink>
      <span className="text-sm text-muted-foreground">{status}</span>
      <PageLink href={nextHref} label={nextLabel === "Next" ? "Next page" : undefined}>
        {nextLabel}
        <ChevronRight aria-hidden="true" />
      </PageLink>
    </nav>
  );
}

function PageLink({ href, label, children }: { href: string | null; label?: string; children: ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" size="sm" className="h-11 sm:h-8" disabled aria-label={label}>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="outline" size="sm" className="h-11 sm:h-8">
      <Link href={href} aria-label={label}>
        {children}
      </Link>
    </Button>
  );
}
