import { cache } from "react";
import { redirect } from "next/navigation";

import { getAllowedEmailDomain } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { isAllowedEmailDomain } from "./email-domain";
import { hasRole, normalizeRole, type Role } from "./roles";

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: Role;
};

/**
 * Returns the signed-in user with their role, or null. Server-only.
 * Cached per request, so calling it from several components costs one lookup.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return null;

  // Defense in depth: the callback already rejects other domains.
  if (!isAllowedEmailDomain(user.email, getAllowedEmailDomain())) return null;

  const { data: roleRow } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  const meta = user.user_metadata ?? {};
  return {
    id: user.id,
    email: user.email,
    name: String(meta.full_name ?? meta.name ?? user.email.split("@")[0]),
    avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
    role: normalizeRole(roleRow?.role),
  };
});

/** Use in pages/actions that need a signed-in user. Redirects to /login otherwise. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Use in admin pages/actions. Redirects to /forbidden if the role does not match. */
export async function requireRole(required: Role | readonly Role[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (!hasRole(user.role, required)) redirect("/forbidden");
  return user;
}
