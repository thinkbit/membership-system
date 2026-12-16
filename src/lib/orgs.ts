import { cache } from "react";

import { slugSchema } from "@/lib/domain/organization";
import { requireOfficerMfa } from "@/lib/auth/mfa";
import { isOfficerRole } from "@/lib/auth/mfa-rules";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { OrganizationSettings, OrgRole } from "@/lib/supabase/types";

/** How the signed-in user relates to an org: an officer role, a claimed member, or a platform admin (read-only). */
export type OrgAccess = OrgRole | "member" | "platform_admin";

export type OrgSummary = {
  id: string;
  slug: string;
  name: string;
  logoPath: string | null;
  primaryColor: string | null;
  settings: OrganizationSettings;
  access: OrgAccess;
};

/**
 * Turns the signed-in user's pending officer invitations (matched on their confirmed email) into
 * org roles. Cached per request; a no-op round trip when nothing is pending. Errors are ignored:
 * the user then simply does not see the invited org yet, and the next request tries again.
 */
const claimMyInvitations = cache(async (): Promise<void> => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("claim_my_invitations");
  if (error) console.error("claim_my_invitations failed", error.code);
});

/**
 * Organizations the signed-in user belongs to (as officer or claimed member), sorted by name.
 * Platform admins are not listed here just because they can read every org.
 * Cached per request. RLS limits every query to rows the user may see.
 */
export const getMyOrganizations = cache(async (): Promise<OrgSummary[]> => {
  const user = await requireUser();
  await claimMyInvitations();
  const supabase = await createClient();

  const [{ data: roles }, { data: memberships }] = await Promise.all([
    supabase.from("org_roles").select("org_id, role").eq("profile_id", user.id),
    supabase.from("members").select("org_id").eq("profile_id", user.id),
  ]);

  const accessByOrg = new Map<string, OrgAccess>();
  for (const row of memberships ?? []) accessByOrg.set(row.org_id, "member");
  for (const row of roles ?? []) accessByOrg.set(row.org_id, row.role); // officer role wins

  if (accessByOrg.size === 0) return [];

  const { data: orgs } = await supabase
    .from("organizations")
    .select("id, slug, name, logo_path, primary_color, settings")
    .in("id", [...accessByOrg.keys()])
    .order("name");

  return (orgs ?? []).map((o) => ({
    id: o.id,
    slug: o.slug,
    name: o.name,
    logoPath: o.logo_path,
    primaryColor: o.primary_color,
    settings: o.settings,
    access: accessByOrg.get(o.id) ?? "member",
  }));
});

/**
 * Loads an org by slug for the signed-in user. Returns null when the slug is malformed, the org
 * does not exist, or RLS hides it (the user is not part of it): callers show a 404 either way,
 * so a visitor cannot tell "does not exist" from "not yours".
 *
 * Officers (owner, admin, treasurer) of the org must have passed authenticator-app 2FA in this
 * session: otherwise this redirects to /mfa/setup or /mfa/verify. Every org page, layout and
 * server action loads the org through here, so none of them is reachable without 2FA.
 */
export const getOrganizationBySlug = cache(async (slug: string): Promise<OrgSummary | null> => {
  if (!slugSchema.safeParse(slug).success) return null;

  const user = await requireUser();
  const supabase = await createClient();

  const { data: org } = await supabase
    .from("organizations")
    .select("id, slug, name, logo_path, primary_color, settings")
    .eq("slug", slug)
    .maybeSingle();
  if (!org) return null;

  const [{ data: role }, { data: member }] = await Promise.all([
    supabase.from("org_roles").select("role").eq("org_id", org.id).eq("profile_id", user.id).maybeSingle(),
    supabase.from("members").select("id").eq("org_id", org.id).eq("profile_id", user.id).limit(1).maybeSingle(),
  ]);

  const access: OrgAccess | null = role?.role ?? (member ? "member" : user.role === "admin" ? "platform_admin" : null);
  if (!access) return null;
  if (isOfficerRole(access)) await requireOfficerMfa(`/o/${org.slug}`);

  return {
    id: org.id,
    slug: org.slug,
    name: org.name,
    logoPath: org.logo_path,
    primaryColor: org.primary_color,
    settings: org.settings,
    access,
  };
});

export function accessLabel(access: OrgAccess): string {
  switch (access) {
    case "owner":
      return "Owner";
    case "admin":
      return "Admin";
    case "treasurer":
      return "Treasurer";
    case "member":
      return "Member";
    case "platform_admin":
      return "Platform admin (read-only)";
  }
}

