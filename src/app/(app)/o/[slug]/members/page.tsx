import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, SearchX, Upload, Users } from "lucide-react";

import { avatarKey, IllustratedAvatar } from "@/components/brand/illustrated-avatar";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, Pagination } from "@/components/list";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { linkClass, TextLink } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { canExportMembers, canImportMembers } from "@/lib/domain/member-edit";
import {
  canViewMembers,
  formatMemberDate,
  MEMBER_SEARCH_MAX_LENGTH,
  MEMBER_SORT_LABELS,
  memberListHref,
  memberListSearchParams,
  memberRangeLabel,
  memberTotalPages,
  nextSortChange,
  parseMemberListParams,
  sortHeaderDescription,
  type MemberListParams,
  type MemberSort,
} from "@/lib/domain/member-list";
import { MEMBER_STATUS_LABELS, MEMBER_STATUSES } from "@/lib/domain/member-status";
import { getOrgLevels } from "@/lib/levels";
import { listMembers } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";
import { cn } from "@/lib/utils";

import { LevelChip } from "./level-chip";
import { MemberStatusBadge } from "./member-status-badge";

export const metadata: Metadata = { title: "Members" };

export default async function MembersPage({ params, searchParams }: PageProps<"/o/[slug]/members">) {
  const [{ slug }, rawQuery] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewMembers(org.access)) forbidden();

  // Server-side validation of every URL param; bad values fall back to defaults.
  const query = parseMemberListParams(rawQuery);
  const basePath = `/o/${org.slug}/members`;

  const [levels, result] = await Promise.all([getOrgLevels(org.id), listMembers(org.id, query)]);
  const levelName = new Map(levels.map((l) => [l.id, l.name]));
  const totalPages = memberTotalPages(result.total);
  const isFiltered = Boolean(query.q || query.status || query.levelId);
  const canImport = canImportMembers(org.access);
  // The export gets the same search, filters and sort as the table (never the page number).
  const exportQuery = memberListSearchParams({ ...query, page: 1 }).toString();
  const exportHref = `${basePath}/export${exportQuery ? `?${exportQuery}` : ""}`;
  const showExport = canExportMembers(org.access) && !result.error && result.total > 0;

  return (
    <Page>
      <PageHeader
        title="Members"
        description={`Everyone with a membership record in ${org.name}${org.access === "platform_admin" ? " (read-only)." : "."}`}
        actions={
          canImport || showExport ? (
            <>
              {canImport && (
                <Button asChild>
                  <Link href={`${basePath}/import`}>
                    <Upload aria-hidden="true" />
                    Import CSV
                  </Link>
                </Button>
              )}
              {showExport && (
                <Button asChild variant="outline">
                  {/* A plain link: the route handler answers with a file download. */}
                  <a href={exportHref} download>
                    <Download aria-hidden="true" />
                    {isFiltered ? `Export ${result.total.toLocaleString("en-PH")} to CSV` : "Export CSV"}
                  </a>
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      <FilterBar
        action={basePath}
        label="Search and filter members"
        clearHref={isFiltered ? memberListHref(basePath, { ...query, q: "", status: null, levelId: null }) : null}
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
            className="h-11 sm:h-9"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="status">Status</Label>
          <NativeSelect id="status" name="status" defaultValue={query.status ?? ""} className="h-11 sm:h-9">
            <option value="">All statuses</option>
            {MEMBER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {MEMBER_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-2">
          <Label htmlFor="level">Level</Label>
          <NativeSelect id="level" name="level" defaultValue={query.levelId ?? ""} className="h-11 sm:h-9">
            <option value="">All levels</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.active ? "" : " (inactive)"}
              </option>
            ))}
          </NativeSelect>
        </div>
        {/* Keep the chosen sort when searching; paging restarts at 1. */}
        {query.sort !== "name" && <input type="hidden" name="sort" value={query.sort} />}
        {query.dir !== "asc" && <input type="hidden" name="dir" value={query.dir} />}
      </FilterBar>

      {rawQuery.export === "failed" && (
        <Notice tone="error" title="We could not export the members">
          Nothing was downloaded. Check your connection, then try the export again.
        </Notice>
      )}

      {result.error ? (
        <Notice
          tone="error"
          title="We could not load the members"
          action={
            <Button asChild variant="outline">
              {/* A full page load, so the list is read again from the database. */}
              <a href={memberListHref(basePath, query)}>Try again</a>
            </Button>
          }
        >
          Check your connection, then try again.
        </Notice>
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
          <EmptyState
            icon={Users}
            title="No members yet"
            description="Approved applications and imported members appear here."
            action={
              canImport ? (
                <Button asChild>
                  <Link href={`${basePath}/import`}>Import members from CSV</Link>
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {result.rows.length === 0
              ? `Page ${query.page} is past the last page.`
              : memberRangeLabel(query.page, result.total)}
          </p>

          <Table label={`Members of ${org.name}`}>
            <TableCaption>Members of {org.name}</TableCaption>
            <TableHeader>
              <TableRow>
                <SortHeader sort="member_no" query={query} basePath={basePath} />
                <SortHeader sort="name" query={query} basePath={basePath} />
                <TableHead className="hidden md:table-cell">Email</TableHead>
                <TableHead className="hidden sm:table-cell">Level</TableHead>
                <TableHead>Status</TableHead>
                <SortHeader sort="expires_on" query={query} basePath={basePath} className="hidden sm:table-cell" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((m) => (
                <TableRow key={m.id} className="hover:bg-muted/40">
                  <TableCell className="whitespace-nowrap tabular-nums">{m.member_no ?? "—"}</TableCell>
                  <TableHead scope="row">
                    <span className="flex items-center gap-3">
                      <IllustratedAvatar
                        seed={avatarKey({ id: m.id, email: m.email, name: m.full_name })}
                        className="size-9"
                      />
                      <span className="min-w-0">
                        <TextLink href={`${basePath}/${m.id}`}>{m.full_name}</TextLink>
                        <span className="block text-xs font-normal break-all text-muted-foreground md:hidden">
                          {m.email}
                        </span>
                      </span>
                    </span>
                  </TableHead>
                  <TableCell className="hidden break-all md:table-cell">{m.email}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {levelName.has(m.level_id) ? <LevelChip name={levelName.get(m.level_id) ?? ""} /> : "—"}
                  </TableCell>
                  <TableCell>
                    <MemberStatusBadge status={m.status} explain />
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">
                    {formatMemberDate(m.expires_on)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <Pagination
            previousHref={
              query.page > 1 ? memberListHref(basePath, query, { page: Math.min(query.page - 1, totalPages) }) : null
            }
            nextHref={query.page < totalPages ? memberListHref(basePath, query, { page: query.page + 1 }) : null}
            status={`Page ${Math.min(query.page, totalPages)} of ${totalPages}`}
          />
        </>
      )}
    </Page>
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
    <TableHead
      className={className}
      aria-sort={active ? (query.dir === "asc" ? "ascending" : "descending") : undefined}
    >
      <Link
        href={memberListHref(basePath, query, nextSortChange(query, sort))}
        // Starts with the visible label (WCAG 2.5.3), then the order and what activating it does.
        aria-label={`${MEMBER_SORT_LABELS[sort]}${sortHeaderDescription(query, sort)}`}
        className={linkClass(
          "primary",
          cn("inline-flex items-center gap-1 text-muted-foreground", active && "text-foreground"),
        )}
      >
        {MEMBER_SORT_LABELS[sort]}
        <Icon aria-hidden="true" className="size-3.5" />
      </Link>
    </TableHead>
  );
}
