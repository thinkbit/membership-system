import { z } from "zod";

import { applyMemberListQuery, MEMBER_PAGE_SIZE, type MemberListParams } from "@/lib/domain/member-list";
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
