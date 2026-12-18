import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";

import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";

import { cn } from "@/lib/utils";

/**
 * Shared page layout (UI.md "Page layout"). Every page is:
 *
 *   <Page width="...">
 *     <PageHeader breadcrumbs={...} title="..." description="..." actions={<Button>Primary</Button>} />
 *     ...content, grouped in <PageSection>s...
 *   </Page>
 *
 * Widths: "full" for tables and dashboards, "content" for reading pages and lists of cards,
 * "form" for single-column forms, "narrow" for short one-card pages (create org, verify).
 */
const WIDTHS = {
  full: "",
  wide: "mx-auto max-w-5xl",
  content: "mx-auto max-w-3xl",
  form: "mx-auto max-w-2xl",
  narrow: "mx-auto max-w-xl",
} as const;

export type PageWidth = keyof typeof WIDTHS;

export function Page({
  width = "full",
  className,
  children,
}: {
  width?: PageWidth;
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("w-full min-w-0 space-y-6", WIDTHS[width], className)}>{children}</div>;
}

export type Crumb = { label: string; href?: string };

/** "Parent / Child / Current" trail. The last item is the current page and is not a link. */
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {item.href && !last ? (
                <Link
                  href={item.href}
                  className="rounded-sm break-words underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={cn("break-words", last && "text-foreground")}>
                  {item.label}
                </span>
              )}
              {!last && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

type PageHeaderProps = {
  title: ReactNode;
  /** One or two sentences under the title: what this page is for. */
  description?: ReactNode;
  /** The page's primary action (and at most one or two secondary ones), right of the title. */
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  /** Small badges next to the title (status, "Archived", "Read-only"). */
  badges?: ReactNode;
  /** Id for the h1, for aria-labelledby. */
  titleId?: string;
  /** A picture left of the title, such as the member's avatar. Decorative. */
  leading?: ReactNode;
  className?: string;
};

/** The page title block: breadcrumbs, h1, description and primary action, the same on every page. */
export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  badges,
  titleId,
  leading,
  className,
}: PageHeaderProps) {
  return (
    <header data-slot="page-header" className={cn("space-y-3", className)}>
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          {leading}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 id={titleId} className="text-3xl leading-tight font-bold tracking-tight break-words sm:text-4xl">
                {title}
              </h1>
              {badges}
            </div>
            {description && <div className="max-w-prose text-base text-muted-foreground">{description}</div>}
          </div>
        </div>
        {actions && (
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end [&>*]:w-full sm:[&>*]:w-auto">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

type PageSectionProps = {
  /** Section heading (h2). Leave out for a section that only groups content. */
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Id for the h2; the section is labelled by it. Required when title is set. */
  id?: string;
  /** Optional icon chip before the heading (UI.md "Brand": icons). */
  icon?: LucideIcon;
  iconTone?: IconChipTone;
  className?: string;
  children: ReactNode;
};

/** A titled block inside a page: h2, optional description and actions, then content. */
export function PageSection({
  title,
  description,
  actions,
  id,
  icon,
  iconTone,
  className,
  children,
}: PageSectionProps) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section aria-labelledby={title ? headingId : undefined} className={cn("space-y-3", className)}>
      {(title || actions) && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            {title && (
              <h2 id={headingId} className="flex items-center gap-2.5 text-xl font-bold tracking-tight break-words">
                {icon && <IconChip icon={icon} tone={iconTone} size="sm" />}
                {title}
              </h2>
            )}
            {description && <div className="text-sm text-muted-foreground">{description}</div>}
          </div>
          {actions && (
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap [&>*]:w-full sm:[&>*]:w-auto">
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}
