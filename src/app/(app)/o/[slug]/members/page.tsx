import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, SearchX, Users } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  canViewMembers,
  formatMemberDate,
  MEMBER_SEARCH_MAX_LENGTH,
  MEMBER_SORT_LABELS,
  memberListHref,
  memberRangeLabel,
  memberTotalPages,
  nextSortChange,
  parseMemberListParams,
  type MemberListParams,
  type MemberSort,
} from "@/lib/domain/member-list";
import { MEMBER_STATUS_LABELS, MEMBER_STATUSES } from "@/lib/domain/member-status";
import { getOrgLevels } from "@/lib/levels";
import { listMembers } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";
import { cn } from "@/lib/utils";

import { MemberStatusBadge } from "./member-status-badge";

export const metadata: Metadata = { title: "Members" };

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30";

const linkClass =
  "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

export default async function MembersPage({ params, searchParams }: PageProps<"/o/[slug]/members">) {
  const [{ slug }, rawQuery] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewMembers(org.access)) redirect("/forbidden");

  // Server-side validation of every URL param; bad values fall back to defaults.
  const query = parseMemberListParams(rawQuery);
  const basePath = `/o/${org.slug}/members`;

  const [levels, result] = await Promise.all([getOrgLevels(org.id), listMembers(org.id, query)]);
  const levelName = new Map(levels.map((l) => [l.id, l.name]));
  const totalPages = memberTotalPages(result.total);
  const isFiltered = Boolean(query.q || query.status || query.levelId);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-muted-foreground">
          Everyone with a membership record in {org.name}
          {org.access === "platform_admin" ? " (read-only)." : "."}
        </p>
      </div>

      <Form
        action={basePath}
        role="search"
        aria-label="Search and filter members"
        className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
      >
        <div className="space-y-2 sm:col-span-2 lg:col-span-1">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={query.q}
            maxLength={MEMBER_SEARCH_MAX_LENGTH}
            placeholder="Name, email or member no."
            autoComplete="off"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="status">Status</Label>
          <select id="status" name="status" defaultValue={query.status ?? ""} className={selectClass}>
            <option value="">All statuses</option>
            {MEMBER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {MEMBER_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="level">Level</Label>
          <select id="level" name="level" defaultValue={query.levelId ?? ""} className={selectClass}>
            <option value="">All levels</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
        </div>
        {/* Keep the chosen sort when searching; paging restarts at 1. */}
        {query.sort !== "name" && <input type="hidden" name="sort" value={query.sort} />}
        {query.dir !== "asc" && <input type="hidden" name="dir" value={query.dir} />}
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1">
          <Button type="submit" className="flex-1 lg:flex-none">
            <Search aria-hidden="true" />
            Apply
          </Button>
          {isFiltered && (
            <Button asChild variant="ghost">
              <Link href={memberListHref(basePath, { ...query, q: "", status: null, levelId: null })}>Clear</Link>
            </Button>
          )}
        </div>
      </Form>

      {result.error ? (
        <p role="alert" className="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
          {result.error}
        </p>
      ) : result.total === 0 ? (
        isFiltered ? (
          <EmptyState
            icon={SearchX}
            title="No members match"
            description="Try another name, email or member number, or clear the filters."
            action={
              <Button asChild variant="outline">
                <Link href={basePath}>Clear search and filters</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState icon={Users} title="No members yet" description="Approved applications and imports appear here." />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {result.rows.length === 0
              ? `Page ${query.page} is past the last page.`
              : memberRangeLabel(query.page, result.total)}
          </p>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">Members of {org.name}</caption>
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
                <tr>
                  <SortHeader sort="member_no" query={query} basePath={basePath} />
                  <SortHeader sort="name" query={query} basePath={basePath} />
                  <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">
                    Email
                  </th>
                  <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">
                    Level
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <SortHeader sort="expires_on" query={query} basePath={basePath} className="hidden sm:table-cell" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {result.rows.map((m) => (
                  <tr key={m.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">{m.member_no ?? "—"}</td>
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      <Link href={`${basePath}/${m.id}`} className={cn(linkClass, "text-primary")}>
                        {m.full_name}
                      </Link>
                      <span className="block text-xs font-normal break-all text-muted-foreground md:hidden">
                        {m.email}
                      </span>
                    </th>
                    <td className="hidden px-4 py-3 break-all md:table-cell">{m.email}</td>
                    <td className="hidden px-4 py-3 sm:table-cell">{levelName.get(m.level_id) ?? "—"}</td>
                    <td className="px-4 py-3">
                      <MemberStatusBadge status={m.status} />
                    </td>
                    <td className="hidden px-4 py-3 whitespace-nowrap sm:table-cell">
                      {formatMemberDate(m.expires_on)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <nav aria-label="Pagination" className="flex items-center justify-between gap-2">
            <PageLink
              href={query.page > 1 ? memberListHref(basePath, query, { page: Math.min(query.page - 1, totalPages) }) : null}
              label="Previous"
            >
              <ChevronLeft aria-hidden="true" />
              Previous
            </PageLink>
            <span className="text-sm text-muted-foreground">
              Page {Math.min(query.page, totalPages)} of {totalPages}
            </span>
            <PageLink
              href={query.page < totalPages ? memberListHref(basePath, query, { page: query.page + 1 }) : null}
              label="Next"
            >
              Next
              <ChevronRight aria-hidden="true" />
            </PageLink>
          </nav>
        </>
      )}
    </div>
  );
}

function SortHeader({
  sort,
  query,
  basePath,
  className,
}: {
  sort: MemberSort;
  query: MemberListParams;
  basePath: string;
  className?: string;
}) {
  const active = query.sort === sort;
  const Icon = !active ? ArrowUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      className={cn("px-4 py-3 font-medium", className)}
      aria-sort={active ? (query.dir === "asc" ? "ascending" : "descending") : undefined}
    >
      <Link
        href={memberListHref(basePath, query, nextSortChange(query, sort))}
        className={cn(linkClass, "inline-flex items-center gap-1 uppercase", active && "text-foreground")}
      >
        {MEMBER_SORT_LABELS[sort]}
        <Icon aria-hidden="true" className="size-3.5" />
        <span className="sr-only">
          {active ? `, sorted ${query.dir === "asc" ? "ascending" : "descending"}. Click to reverse.` : ", click to sort."}
        </span>
      </Link>
    </th>
  );
}

function PageLink({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" size="sm" disabled aria-label={`${label} page`}>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href} aria-label={`${label} page`}>
        {children}
      </Link>
    </Button>
  );
}
