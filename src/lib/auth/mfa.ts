import { cache } from "react";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import {
  hasVerifiedTotp,
  isOfficerRole,
  mfaStepPath,
  normalizeAal,
  officerMfaStep,
  type Aal,
  type MfaStep,
} from "./mfa-rules";
import { getAuthUser, requireUser } from "./session";

export type OfficerMfaStatus = {
  isOfficer: boolean;
  aal: Aal;
  /** Id of the verified authenticator-app factor, if any. */
  verifiedFactorId: string | null;
  step: MfaStep;
};

/**
 * Officer 2FA status for the signed-in user, read on the server:
 * - officer role from membership.org_roles (RLS lets a user read their own rows),
 * - verified factors from the Auth server (getUser), never from the cookie alone,
 * - the session's assurance level (aal) from the verified JWT claims.
 * Cached per request. Redirects to /login when signed out.
 */
export const getOfficerMfaStatus = cache(async (): Promise<OfficerMfaStatus> => {
  const user = await requireUser();
  const authUser = await getAuthUser();
  const supabase = await createClient();

  const [{ data: roles, error: rolesError }, { data: claimsData }] = await Promise.all([
    supabase.from("org_roles").select("role").eq("profile_id", user.id).limit(1),
    supabase.auth.getClaims(),
  ]);

  // Never guess: the 2FA pages show their error state instead.
  if (rolesError) throw new Error("Could not load your officer roles.");

  const isOfficer = (roles ?? []).some((row) => isOfficerRole(row.role));
  const factors = authUser?.factors ?? [];
  const verified = factors.find((f) => f.factor_type === "totp" && f.status === "verified");
  const aal = normalizeAal(claimsData?.claims?.aal);

  return {
    isOfficer,
    aal,
    verifiedFactorId: verified?.id ?? null,
    step: officerMfaStep({ isOfficer, hasVerifiedFactor: hasVerifiedTotp(factors), aal }),
  };
});

/**
 * Call before showing or changing anything as an org officer. Sends an officer without
 * an authenticator app to /mfa/setup, and one whose session has not passed 2FA to /mfa/verify.
 * Server actions are plain POST endpoints, so they must call it too (getOrganizationBySlug does).
 */
export async function requireOfficerMfa(next: string): Promise<void> {
  await requireUser();
  const authUser = await getAuthUser();
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();

  const step = officerMfaStep({
    isOfficer: true,
    hasVerifiedFactor: hasVerifiedTotp(authUser?.factors),
    aal: normalizeAal(claimsData?.claims?.aal),
  });
  const path = mfaStepPath(step, next);
  if (path) redirect(path);
}
