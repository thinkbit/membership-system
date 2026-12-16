import Link from "next/link";
import { SearchX, Users } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/list";
import { linkClass } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import {
  describeDirectoryResults,
  directoryQueryString,
  hasDirectoryFilters,
  type DirectoryEntry,
  type DirectoryPage,
  type DirectoryQuery,
} from "@/lib/domain/member-directory";
import { formatMemberDate } from "@/lib/domain/member-list";

type Props = {
  page: DirectoryPage;
  query: DirectoryQuery;
  /** The page's own path, for pagination and "clear search" links. */
  basePath: string;
};

/** One labelled value of an entry. Only values the member chose are ever in `entry`. */
function details(entry: DirectoryEntry): { label: string; value: React.ReactNode }[] {
  const rows: { label: string; value: React.ReactNode }[] = [];
  if (entry.level) rows.push({ label: "Level", value: entry.level });
  if (entry.batch) rows.push({ label: "Batch", value: entry.batch });
  if (entry.memberNo) rows.push({ label: "Member no.", value: entry.memberNo });
  if (entry.memberSince) rows.push({ label: "Member since", value: formatMemberDate(entry.memberSince) });
  for (const field of entry.custom) rows.push({ label: field.label, value: field.value });
  if (entry.email) {
    rows.push({
      label: "Email",
      value: (
        <a href={`mailto:${entry.email}`} className={linkClass("inline", "[overflow-wrap:anywhere]")}>
          {entry.email}
        </a>
      ),
    });
  }
  if (entry.phone) {
    rows.push({
      label: "Phone",
      value: (
        <a href={`tel:${entry.phone.replace(/[^\d+]/g, "")}`} className={linkClass("inline")}>
          {entry.phone}
        </a>
      ),
    });
  }
  return rows;
}

/** The directory's search results: one card per member, then Previous/Next (MEM-08-5). */
export function DirectoryResults({ page, query, basePath }: Props) {
  if (page.total === 0) {
    return hasDirectoryFilters(query) ? (
      <EmptyState
        icon={SearchX}
        title="No members found"
        description="No listed member matches this search. Try another name, or clear the filters."
        action={
          <Button asChild variant="outline">
            <Link href={basePath}>Clear search</Link>
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={Users}
        title="No one is listed yet"
        description="Members appear here once they choose to be listed in the directory."
      />
    );
  }

  const current = Math.min(page.page, page.pageCount);
  return (
    <section aria-labelledby="directory-results-heading" className="space-y-4">
      <h2 id="directory-results-heading" className="text-sm font-medium text-muted-foreground">
        {describeDirectoryResults(page)}
      </h2>

      {page.entries.length > 0 ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {page.entries.map((entry, i) => {
            const rows = details(entry);
            return (
              <li key={`${entry.name}-${i}`} className="rounded-xl border bg-card p-4 shadow-xs">
                <h3 className="font-semibold break-words">{entry.name}</h3>
                {rows.length > 0 ? (
                  <dl className="mt-3 space-y-2 text-sm">
                    {rows.map((row) => (
                      <div key={row.label}>
                        <dt className="text-xs text-muted-foreground break-words">{row.label}</dt>
                        <dd className="break-words">{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">Shares their name only.</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">There are no more results on this page.</p>
      )}

      {page.pageCount > 1 && (
        <Pagination
          previousHref={current > 1 ? `${basePath}${directoryQueryString(query, current - 1)}` : null}
          nextHref={current < page.pageCount ? `${basePath}${directoryQueryString(query, current + 1)}` : null}
          status={`Page ${current} of ${page.pageCount}`}
        />
      )}
    </section>
  );
}
