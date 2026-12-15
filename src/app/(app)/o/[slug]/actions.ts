"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";

import { isAllowedEmailDomain } from "@/lib/auth/email-domain";
import { requireUser } from "@/lib/auth/session";
import {
  canManageOrganization,
  isAlreadyOfficerError,
  isOwnLogoPath,
  LOGO_TYPES,
  parseBranding,
  parseInvite,
  parseMembershipYear,
  sniffImageType,
  validateLogoFile,
  type BrandingFieldErrors,
  type InviteFieldErrors,
  type MembershipYearFieldErrors,
} from "@/lib/domain/organization-settings";
import { getAllowedEmailDomain } from "@/lib/env";
import { ORG_LOGO_BUCKET } from "@/lib/org-logo";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

/** "wizard" continues to the next setup step; "settings" returns to the settings page. */
export type FormMode = "wizard" | "settings";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Resolves the org and checks the caller is an owner or admin of it. Server actions are plain POST
 * endpoints, so this runs first on every write; RLS (organizations_update_managers, org-logos
 * storage policies, invite_officer()) is the backstop. Signed-out callers go to /login, officers
 * without 2FA to /mfa (getOrganizationBySlug), and everyone else who is not an owner or admin of
 * this org (treasurer, member, platform admin, outsider, bad slug) gets HTTP 403 (MEM-02-3).
 */
async function getManagedOrg(slug: unknown): Promise<{ org: OrgSummary }> {
  await requireUser();
  const org = typeof slug === "string" ? await getOrganizationBySlug(slug) : null;
  if (!org || !canManageOrganization(org.access)) forbidden();
  return { org };
}

/** Best effort: a failed audit write must not undo a saved change, but it is logged on the server. */
async function audit(
  supabase: SupabaseClient,
  orgId: string,
  action: string,
  targetId: string,
  before: Json | null,
  after: Json | null,
) {
  const { error } = await supabase.rpc("log_audit", {
    org_id: orgId,
    action,
    target_table: "organizations",
    target_id: targetId,
    before,
    after,
  });
  if (error) console.error(`audit ${action} failed`, error.code);
}

function revalidateOrgPages(slug: string) {
  revalidatePath(`/o/${slug}`, "layout"); // header (name, logo, colour) is in the org layout
  revalidatePath(`/o/${slug}`); // public landing page
  revalidatePath(`/apply/${slug}`);
}

// ---------------------------------------------------------------------------------------------
// Branding (+ name on the settings page)
// ---------------------------------------------------------------------------------------------

export type BrandingValues = { name: string; primary_color: string };

export type BrandingState = {
  errors?: BrandingFieldErrors;
  message?: string;
  values?: BrandingValues;
};

/**
 * Saves the org's brand colour and logo (and its name when the form has a name field).
 * Validation happens before anything is uploaded; a logo is uploaded first and the old one is
 * deleted only after the organization row points at the new one.
 */
export async function saveBranding(
  slug: string,
  mode: FormMode,
  _prev: BrandingState,
  formData: FormData,
): Promise<BrandingState> {
  const hasName = formData.has("name");
  const values: BrandingValues = {
    name: formData.get("name")?.toString() ?? "",
    primary_color: formData.get("primary_color")?.toString() ?? "",
  };

  const { org } = await getManagedOrg(slug);
  if (!hasName) values.name = org.name;

  const parsed = parseBranding({
    ...(hasName ? { name: values.name } : {}),
    primary_color: values.primary_color,
  });
  const errors: BrandingFieldErrors = parsed.ok ? {} : { ...parsed.errors };

  // Logo: an optional new file, or a request to remove the current one.
  const file = formData.get("logo");
  const removeLogo = formData.get("remove_logo") === "on";
  let logoBytes: Uint8Array | null = null;
  if (file instanceof File && file.size > 0) {
    logoBytes = new Uint8Array(await file.arrayBuffer());
    const problem = validateLogoFile(file, logoBytes);
    if (problem) errors.logo = problem;
  }

  if (!parsed.ok || errors.logo) return { errors, values };

  const supabase = await createClient();
  const previousLogo = (
    await supabase.from("organizations").select("logo_path").eq("id", org.id).maybeSingle()
  ).data?.logo_path ?? null;

  let newLogoPath: string | null = null;
  if (logoBytes) {
    const mime = sniffImageType(logoBytes);
    if (!mime) return { errors: { logo: "Upload a JPG, PNG or WebP image." }, values };
    // <org_id>/<unique file>: the first folder must be the org id or Storage RLS denies the upload.
    newLogoPath = `${org.id}/${randomUUID()}.${LOGO_TYPES[mime]}`;
    const { error: uploadError } = await supabase.storage
      .from(ORG_LOGO_BUCKET)
      .upload(newLogoPath, logoBytes, { contentType: mime, upsert: false });
    if (uploadError) {
      return { message: "We could not upload the logo. Please try again.", values };
    }
  }

  const update: { name?: string; primary_color: string | null; logo_path?: string | null } = {
    primary_color: parsed.data.primary_color,
  };
  if (parsed.data.name !== undefined) update.name = parsed.data.name;
  if (newLogoPath) update.logo_path = newLogoPath;
  else if (removeLogo) update.logo_path = null;

  const { data: updated, error } = await supabase
    .from("organizations")
    .update(update)
    .eq("id", org.id)
    .select("id, name, primary_color, logo_path")
    .maybeSingle();

  // RLS filters a denied update to zero rows instead of raising an error.
  if (error || !updated) {
    if (newLogoPath) await supabase.storage.from(ORG_LOGO_BUCKET).remove([newLogoPath]);
    return { message: "We could not save your changes. Please try again.", values };
  }

  // Only ever delete a file in this org's own folder: a caller who manages two orgs could
  // otherwise point logo_path at the other org's logo and have it deleted here (MEM-01-3).
  if (
    (newLogoPath || removeLogo) &&
    previousLogo &&
    previousLogo !== updated.logo_path &&
    isOwnLogoPath(org.id, previousLogo)
  ) {
    await supabase.storage.from(ORG_LOGO_BUCKET).remove([previousLogo]); // best effort
  }

  await audit(
    supabase,
    org.id,
    "organization.update_branding",
    org.id,
    { name: org.name, primary_color: org.primaryColor, logo_path: previousLogo },
    { name: updated.name, primary_color: updated.primary_color, logo_path: updated.logo_path },
  );

  revalidateOrgPages(slug);
  redirect(mode === "wizard" ? `/o/${slug}/setup?step=3` : `/o/${slug}/settings?saved=branding`);
}

// ---------------------------------------------------------------------------------------------
// Membership year and grace period
// ---------------------------------------------------------------------------------------------

export type MembershipYearValues = { membership_year: string; grace_days: string };

export type MembershipYearState = {
  errors?: MembershipYearFieldErrors;
  message?: string;
  values?: MembershipYearValues;
};

export async function saveMembershipYear(
  slug: string,
  mode: FormMode,
  _prev: MembershipYearState,
  formData: FormData,
): Promise<MembershipYearState> {
  const values: MembershipYearValues = {
    membership_year: formData.get("membership_year")?.toString() ?? "",
    grace_days: formData.get("grace_days")?.toString() ?? "",
  };

  const { org } = await getManagedOrg(slug);

  const parsed = parseMembershipYear(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  // Merge into the current settings so directory_enabled and plan are left untouched.
  const { data: current } = await supabase.from("organizations").select("settings").eq("id", org.id).maybeSingle();
  if (!current) return { message: "We could not save your changes. Please try again.", values };

  const settings = { ...current.settings, ...parsed.data };
  const { data: updated, error } = await supabase
    .from("organizations")
    .update({ settings })
    .eq("id", org.id)
    .select("id")
    .maybeSingle();
  if (error || !updated) return { message: "We could not save your changes. Please try again.", values };

  await audit(
    supabase,
    org.id,
    "organization.update_membership_year",
    org.id,
    { membership_year: current.settings.membership_year, grace_days: current.settings.grace_days },
    { membership_year: parsed.data.membership_year, grace_days: parsed.data.grace_days },
  );

  revalidateOrgPages(slug);
  redirect(mode === "wizard" ? `/o/${slug}/setup?step=4` : `/o/${slug}/settings?saved=year`);
}

// ---------------------------------------------------------------------------------------------
// Officer invites
// ---------------------------------------------------------------------------------------------

export type InviteState = {
  errors?: InviteFieldErrors;
  message?: string;
  /** Set after a successful invite so the form can confirm it and reset. */
  invitedEmail?: string;
  values?: { email: string; role: string };
};

/**
 * Invites an officer by email. membership.invite_officer() stores the invite and queues exactly one
 * outbox row (template officer_invite) in one transaction: no real email is ever sent. The person
 * becomes an officer when they sign in with that email (claim_my_invitations()).
 */
export async function inviteOfficer(slug: string, _prev: InviteState, formData: FormData): Promise<InviteState> {
  const values = {
    email: formData.get("email")?.toString() ?? "",
    role: formData.get("role")?.toString() ?? "",
  };

  const { org } = await getManagedOrg(slug);

  const parsed = parseInvite(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  // Only company addresses can sign in (ALLOWED_EMAIL_DOMAIN), so an invite to any other address could never be used.
  const allowedDomain = getAllowedEmailDomain();
  if (!isAllowedEmailDomain(parsed.data.email, allowedDomain)) {
    return {
      errors: { email: `Only @${allowedDomain || "(not configured)"} addresses can sign in to this app.` },
      values,
    };
  }

  const supabase = await createClient();
  const { data: inviteId, error } = await supabase.rpc("invite_officer", {
    org: org.id,
    invitee_email: parsed.data.email,
    invitee_role: parsed.data.role,
  });

  if (isAlreadyOfficerError(error)) {
    return { errors: { email: "This person is already an officer of the organization." }, values };
  }
  if (error || !inviteId) {
    return { message: "We could not send the invitation. Please try again.", values };
  }

  await audit(supabase, org.id, "organization.invite_officer", org.id, null, {
    invite_id: inviteId,
    email: parsed.data.email,
    role: parsed.data.role,
  });

  revalidatePath(`/o/${slug}/setup`);
  revalidatePath(`/o/${slug}/settings`);
  return { invitedEmail: parsed.data.email, values: { email: "", role: parsed.data.role } };
}
