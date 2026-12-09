import { cache } from "react";

import { requireUser } from "@/lib/auth/session";
import { isMemberStatus, type MemberStatus } from "@/lib/domain/member-status";
import { createClient } from "@/lib/supabase/server";

export type MyMembership = {
  memberId: string;
  orgName: string;
  orgSlug: string;
  memberNo: string | null;
  levelName: string | null;
  status: MemberStatus;
  expiresOn: string | null;
};

export class MembershipsLoadError extends Error {
  constructor() {
    super("Could not load your memberships.");
    this.name = "MembershipsLoadError";
  }
}

/**
 * The signed-in user's own (claimed) member rows, with org and level names, sorted by org name.
 * RLS only returns rows where members.profile_id = auth.uid(). Cached per request.
 */
export const getMyMemberships = cache(async (): Promise<MyMembership[]> => {
  const user = await requireUser();
  const supabase = await createClient();

  const { data: rows, error } = await supabase
    .from("members")
    .select("id, org_id, level_id, member_no, status, expires_on")
    .eq("profile_id", user.id);
  if (error) throw new MembershipsLoadError();
  if (!rows || rows.length === 0) return [];

  const orgIds = [...new Set(rows.map((r) => r.org_id))];
  const levelIds = [...new Set(rows.map((r) => r.level_id))];
  const [orgs, levels] = await Promise.all([
    supabase.from("organizations").select("id, name, slug").in("id", orgIds),
    supabase.from("membership_levels").select("id, name").in("id", levelIds),
  ]);
  if (orgs.error || levels.error) throw new MembershipsLoadError();

  const orgById = new Map(orgs.data.map((o) => [o.id, o]));
  const levelById = new Map(levels.data.map((l) => [l.id, l.name]));

  return rows
    .flatMap((r) => {
      const org = orgById.get(r.org_id);
      if (!org || !isMemberStatus(r.status)) return [];
      return [
        {
          memberId: r.id,
          orgName: org.name,
          orgSlug: org.slug,
          memberNo: r.member_no,
          levelName: levelById.get(r.level_id) ?? null,
          status: r.status,
          expiresOn: r.expires_on,
        },
      ];
    })
    .sort((a, b) => a.orgName.localeCompare(b.orgName));
});
