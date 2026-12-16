import { z } from "zod";

import { EXPORT_MAX_ROWS, type ExportMember } from "@/lib/domain/member-export";
import {
  buildStatusTimeline,
  type ActorProfile,
  type StatusHistoryEntry,
  type StatusHistoryRow,
} from "@/lib/domain/member-history";
import { emailKey } from "@/lib/domain/member-import";
import {
  applyMemberListFilters,
  applyMemberListQuery,
  MEMBER_PAGE_SIZE,
  type MemberListParams,
} from "@/lib/domain/member-list";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/types";

export type MemberRow = Pick<
  Tables<"members">,
  "id" | "member_no" | "full_name" | "email" | "level_id" | "status" | "expires_on"
>;

const MEMBER_ROW_COLUMNS = "id, member_no, full_name, email, level_id, status, expires_on";

export type MemberListResult = {
  rows: MemberRow[];
  total: number;
  error: string | null;
};

/**
 * One page of an org's members plus the total count for the current search and filters.
 * RLS limits rows to orgs the caller is an officer of (or a platform admin); the explicit
 * `org_id` filter keeps the list to this org even for platform admins.
 */
export async function listMembers(orgId: string, params: MemberListParams): Promise<MemberListResult> {
  const supabase = await createClient();
  const query = supabase.from("members").select(MEMBER_ROW_COLUMNS, { count: "exact" });
  const { data, count, error } = await applyMemberListQuery(query, orgId, params, MEMBER_PAGE_SIZE);

  if (error) {
    // PGRST103: the requested page is past the last row (e.g. a stale link after filtering).
    if (error.code === "PGRST103") return { rows: [], total: count ?? 0, error: null };
    console.error("listMembers failed", { code: error.code, message: error.message });
    return { rows: [], total: 0, error: "Members could not be loaded. Try again." };
  }
  return { rows: data ?? [], total: count ?? 0, error: null };
}

export type MemberDetail = Pick<
  Tables<"members">,
  | "id"
  | "org_id"
  | "profile_id"
  | "member_no"
  | "full_name"
  | "email"
  | "level_id"
  | "status"
  | "joined_on"
  | "expires_on"
  | "directory_opt_in"
  | "batch"
  | "consent_at"
  | "created_at"
>;

const MEMBER_DETAIL_COLUMNS =
  "id, org_id, profile_id, member_no, full_name, email, level_id, status, joined_on, expires_on, directory_opt_in, batch, consent_at, created_at";

/**
 * One member of one org. Returns null for a malformed id, a missing member, and a member of
 * another org alike, so the page shows the same 404 in every case.
 */
export async function getMember(orgId: string, memberId: string): Promise<MemberDetail | null> {
  if (!z.uuid().safeParse(memberId).success) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("members")
    .select(MEMBER_DETAIL_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", memberId)
    .maybeSingle();
  return data;
}

/** Rows per request when reading a whole list (PostgREST's default max is 1,000). */
const CHUNK = 1000;

export type StatusHistoryResult = { entries: StatusHistoryEntry[]; error: string | null };

/**
 * A member's status history, newest first, with who made each change (MEM-05-2). RLS limits it to
 * officers of the org (and platform admins); the org id filter keeps it to this org.
 */
export async function getMemberStatusHistory(orgId: string, memberId: string): Promise<StatusHistoryResult> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("member_status_history")
    .select("id, from_status, to_status, reason, changed_by, changed_at")
    .eq("org_id", orgId)
    .eq("member_id", memberId)
    .order("changed_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("getMemberStatusHistory failed", { code: error.code });
    return { entries: [], error: "The status history could not be loaded. Reload the page to try again." };
  }
  const rows: StatusHistoryRow[] = data ?? [];

  const actorIds = [...new Set(rows.map((r) => r.changed_by).filter((id): id is string => Boolean(id)))];
  const profiles = new Map<string, ActorProfile>();
  if (actorIds.length > 0) {
    // Profiles the viewer cannot read (RLS) are simply missing and show as "A former officer".
    const { data: people } = await supabase.from("profiles").select("id, display_name, email").in("id", actorIds);
    for (const p of people ?? []) profiles.set(p.id, p);
  }
  return { entries: buildStatusTimeline(rows, profiles), error: null };
}

/**
 * Every member matching the table's search and filters, in the table's order (MEM-05-2 export).
 * Reads in chunks of 1,000 up to EXPORT_MAX_ROWS. Throws when a chunk cannot be read, so a partial
 * file is never sent.
 */
export async function listMembersForExport(orgId: string, params: MemberListParams): Promise<ExportMember[]> {
  const supabase = await createClient();
  const out: ExportMember[] = [];
  for (let from = 0; from < EXPORT_MAX_ROWS; from += CHUNK) {
    const query = supabase
      .from("members")
      .select("member_no, full_name, email, level_id, status, batch, joined_on, expires_on");
    const { data, error } = await applyMemberListFilters(query, orgId, params).range(from, from + CHUNK - 1);
    if (error) throw new Error(`members export failed (${error.code})`);
    out.push(...(data ?? []));
    if (!data || data.length < CHUNK) break;
  }
  return out;
}

/** Every member email of the org, as emailKey() values, for the import duplicate check. */
export async function getOrgMemberEmailKeys(orgId: string): Promise<Set<string>> {
  const supabase = await createClient();
  const keys = new Set<string>();
  for (let from = 0; ; from += CHUNK) {
    const { data, error } = await supabase
      .from("members")
      .select("email")
      .eq("org_id", orgId)
      .order("id")
      .range(from, from + CHUNK - 1);
    if (error) throw new Error(`member emails could not be read (${error.code})`);
    for (const row of data ?? []) keys.add(emailKey(row.email));
    if (!data || data.length < CHUNK) break;
  }
  return keys;
}
