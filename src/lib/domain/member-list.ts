import { z } from "zod";

import { MEMBER_STATUSES, type MemberStatus } from "./member-status";

/**
 * Members table query rules (MEM-05): which search params are accepted, how the search text is
 * cleaned, and how search, filters, sorting and pagination become a Supabase (PostgREST) query.
 * Pure and framework-free so it can be unit tested; src/lib/members.ts runs it against the DB.
 */

/** Org officers who see the members table. Platform admins also see it, read-only. */
export const MEMBER_VIEWER_ACCESS = ["owner", "admin", "treasurer", "platform_admin"] as const;

export function canViewMembers(access: string | null | undefined): boolean {
  return MEMBER_VIEWER_ACCESS.some((a) => a === access);
}

export const MEMBER_SORTS = ["name", "member_no", "expires_on"] as const;
export type MemberSort = (typeof MEMBER_SORTS)[number];

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export const MEMBER_SORT_LABELS: Record<MemberSort, string> = {
  name: "Name",
  member_no: "Member no.",
  expires_on: "Expiry date",
};

/** DB column behind each sort key. */
export const MEMBER_SORT_COLUMNS: Record<MemberSort, "full_name" | "member_no" | "expires_on"> = {
  name: "full_name",
  member_no: "member_no",
  expires_on: "expires_on",
};

export const MEMBER_PAGE_SIZE = 25;
export const MEMBER_SEARCH_MAX_LENGTH = 100;
/** Highest page number accepted from the URL; far beyond any real org, stops absurd offsets. */
export const MEMBER_MAX_PAGE = 10_000;

export type MemberListParams = {
  /** Cleaned search text ("" = no search). */
  q: string;
  status: MemberStatus | null;
  levelId: string | null;
  sort: MemberSort;
  dir: SortDirection;
  page: number;
};

export const DEFAULT_MEMBER_LIST_PARAMS: MemberListParams = {
  q: "",
  status: null,
  levelId: null,
  sort: "name",
  dir: "asc",
  page: 1,
};

/**
 * Keeps only characters that occur in names, emails and member numbers (letters incl. ñ and
 * accents, digits, space, @ . - + '), collapses whitespace and caps the length. Everything else
 * (%, _, *, commas, parentheses, quotes, backslashes) is dropped, so the text can never act as a
 * LIKE wildcard or break out of the PostgREST filter it is placed in.
 */
export function normalizeMemberSearch(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}@.+'\- ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MEMBER_SEARCH_MAX_LENGTH)
    .trim();
}

/** First value when a search param is repeated (?status=a&status=b). */
const single = (value: unknown) => (Array.isArray(value) ? value[0] : value);

const memberListParamsSchema = z.object({
  q: z.preprocess(single, z.unknown()).transform(normalizeMemberSearch),
  status: z.preprocess(single, z.enum(MEMBER_STATUSES).nullable().catch(null)).default(null),
  level: z.preprocess(single, z.uuid().nullable().catch(null)).default(null),
  sort: z.preprocess(single, z.enum(MEMBER_SORTS).catch("name")).default("name"),
  dir: z.preprocess(single, z.enum(SORT_DIRECTIONS).catch("asc")).default("asc"),
  page: z
    .preprocess(single, z.coerce.number().int().min(1).max(MEMBER_MAX_PAGE).catch(1))
    .default(1),
});

/**
 * Validates the members table URL params on the server. Unknown or malformed values fall back to
 * the defaults instead of erroring, so a hand-edited URL still shows a sensible table.
 */
export function parseMemberListParams(
  searchParams: Record<string, string | string[] | undefined>,
): MemberListParams {
  const parsed = memberListParamsSchema.parse(searchParams);
  return {
    q: parsed.q,
    status: parsed.status,
    levelId: parsed.level,
    sort: parsed.sort,
    dir: parsed.dir,
    page: parsed.page,
  };
}

/** PostgREST `or` filter: name, email or member number contains the (already cleaned) text. */
export function memberSearchFilter(q: string): string | null {
  const term = normalizeMemberSearch(q);
  if (!term) return null;
  // Double quotes keep spaces, dots and @ literal inside the PostgREST filter value.
  const pattern = `"%${term}%"`;
  return [`full_name.ilike.${pattern}`, `email.ilike.${pattern}`, `member_no.ilike.${pattern}`].join(",");
}

/** Zero-based inclusive row range for `.range(from, to)`. */
export function memberPageRange(page: number, pageSize = MEMBER_PAGE_SIZE): { from: number; to: number } {
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
  const from = (safePage - 1) * pageSize;
  return { from, to: from + pageSize - 1 };
}

export function memberTotalPages(total: number, pageSize = MEMBER_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

/**
 * The query builder methods the member list uses. supabase-js's PostgrestFilterBuilder satisfies
 * it; tests pass a recorder.
 */
export interface MemberQueryBuilder<Self> {
  eq(column: string, value: string): Self;
  or(filters: string): Self;
  order(column: string, options: { ascending: boolean; nullsFirst?: boolean }): Self;
  range(from: number, to: number): Self;
}

/**
 * Applies org scope, filters, search, sorting and paging. Rows without a member number or expiry
 * date (applicants, lifetime levels) always sort last. `id` is the final tie-breaker so paging is
 * stable when many members share a name or date.
 */
export function applyMemberListQuery<Q extends MemberQueryBuilder<Q>>(
  query: Q,
  orgId: string,
  params: MemberListParams,
  pageSize = MEMBER_PAGE_SIZE,
): Q {
  const { from, to } = memberPageRange(params.page, pageSize);
  return applyMemberListFilters(query, orgId, params).range(from, to);
}

/**
 * Org scope, filters, search and sorting without paging: the same rows as the table, all pages
 * (the CSV export pages through them itself).
 */
export function applyMemberListFilters<Q extends MemberQueryBuilder<Q>>(query: Q, orgId: string, params: MemberListParams): Q {
  let q = query.eq("org_id", orgId);
  if (params.status) q = q.eq("status", params.status);
  if (params.levelId) q = q.eq("level_id", params.levelId);

  const search = memberSearchFilter(params.q);
  if (search) q = q.or(search);

  const ascending = params.dir === "asc";
  q = q.order(MEMBER_SORT_COLUMNS[params.sort], { ascending, nullsFirst: false });
  if (params.sort !== "name") q = q.order("full_name", { ascending: true });
  return q.order("id", { ascending: true });
}

/**
 * URL search params for a members table link, keeping only non-default values so links stay short.
 * Changing search, filters or sorting resets to page 1 unless a page is given.
 */
export function memberListSearchParams(
  current: MemberListParams,
  changes: Partial<MemberListParams> = {},
): URLSearchParams {
  const resetsPage = ["q", "status", "levelId", "sort", "dir"].some((key) => key in changes);
  const next: MemberListParams = {
    ...current,
    ...(resetsPage ? { page: 1 } : {}),
    ...changes,
  };
  const out = new URLSearchParams();
  if (next.q) out.set("q", next.q);
  if (next.status) out.set("status", next.status);
  if (next.levelId) out.set("level", next.levelId);
  if (next.sort !== DEFAULT_MEMBER_LIST_PARAMS.sort) out.set("sort", next.sort);
  if (next.dir !== DEFAULT_MEMBER_LIST_PARAMS.dir) out.set("dir", next.dir);
  if (next.page > 1) out.set("page", String(next.page));
  return out;
}

export function memberListHref(
  basePath: string,
  current: MemberListParams,
  changes: Partial<MemberListParams> = {},
): string {
  const qs = memberListSearchParams(current, changes).toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/** Clicking the active column flips the direction; another column starts ascending. */
/** How each sort order reads to screen readers: "sorted A to Z", "sorted earliest first". */
export const MEMBER_SORT_DIRECTION_LABELS: Record<MemberSort, Record<SortDirection, string>> = {
  name: { asc: "A to Z", desc: "Z to A" },
  member_no: { asc: "lowest first", desc: "highest first" },
  expires_on: { asc: "earliest first", desc: "latest first" },
};

/**
 * Screen reader text after a sortable column's name (MEM-05-4): its current order, if any, and what
 * activating the link does. "Name" + ", sorted A to Z. Activate to sort Z to A."
 */
export function sortHeaderDescription(current: MemberListParams, sort: MemberSort): string {
  const labels = MEMBER_SORT_DIRECTION_LABELS[sort];
  const next = nextSortChange(current, sort);
  const now = current.sort === sort ? `sorted ${labels[current.dir]}` : "not sorted";
  return `, ${now}. Activate to sort ${labels[next.dir]}.`;
}

export function nextSortChange(current: MemberListParams, sort: MemberSort): Pick<MemberListParams, "sort" | "dir"> {
  if (current.sort === sort) return { sort, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort, dir: "asc" };
}

/** "Showing 26–50 of 1,234 members" (or "No members match"). */
export function memberRangeLabel(page: number, total: number, pageSize = MEMBER_PAGE_SIZE): string {
  if (total <= 0) return "No members match";
  const { from } = memberPageRange(page, pageSize);
  const first = Math.min(from + 1, total);
  const last = Math.min(from + pageSize, total);
  const fmt = new Intl.NumberFormat("en-PH");
  const noun = total === 1 ? "member" : "members";
  return `Showing ${fmt.format(first)}–${fmt.format(last)} of ${fmt.format(total)} ${noun}`;
}

/**
 * A calendar date column ("2027-03-31") as "31 Mar 2027". Date-only values carry no time zone, so
 * they are formatted as-is (in UTC) and never shift a day; null shows as an em dash.
 */
export function formatMemberDate(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return "—";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    date,
  );
}

/** A timestamp ("2026-12-09T05:00:00Z") as a date in Asia/Manila. */
export function formatManilaDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Manila",
  }).format(date);
}
