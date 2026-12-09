import { createClient } from "@/lib/supabase/server";
import type { OrgRole } from "@/lib/supabase/types";

export type PendingInvite = { id: string; email: string; role: OrgRole; createdAt: string };
export type Officer = { profileId: string; name: string; email: string | null; role: OrgRole };

/**
 * Pending officer invitations of one org, newest first. RLS limits this to owners and admins of
 * the org (and platform admins), so other callers get an empty list.
 */
export async function getPendingInvites(orgId: string): Promise<PendingInvite[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("org_invites")
    .select("id, email, role, created_at")
    .eq("org_id", orgId)
    .is("accepted_at", null)
    .order("created_at", { ascending: false });
  return (data ?? []).map((i) => ({ id: i.id, email: i.email, role: i.role, createdAt: i.created_at }));
}

const ROLE_ORDER: Record<OrgRole, number> = { owner: 0, admin: 1, treasurer: 2 };

/** Officers of one org (owners first). Names come from profiles; RLS decides what the caller sees. */
export async function getOrgOfficers(orgId: string): Promise<Officer[]> {
  const supabase = await createClient();
  const { data: roles } = await supabase.from("org_roles").select("profile_id, role").eq("org_id", orgId);
  if (!roles?.length) return [];

  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, display_name, email")
    .in(
      "id",
      roles.map((r) => r.profile_id),
    );
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));

  return roles
    .map((r) => {
      const profile = byId.get(r.profile_id);
      return {
        profileId: r.profile_id,
        name: profile?.display_name || profile?.email || "Officer",
        email: profile?.email ?? null,
        role: r.role,
      };
    })
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
}
