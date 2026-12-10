"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type DirectorySettingState = { message?: string };

const FAILED = "We could not save your changes. Please try again.";

/**
 * Turns the org's member directory on or off (MEM-08-5; settings.directory_enabled, off by
 * default). Owners and admins only: everyone else gets 403 before anything is read or written;
 * RLS (organizations_update_managers) is the backstop. Other settings keys are kept.
 */
export async function saveDirectorySetting(
  slug: string,
  _prev: DirectorySettingState,
  formData: FormData,
): Promise<DirectorySettingState> {
  await requireUser();
  const org = typeof slug === "string" ? await getOrganizationBySlug(slug) : null;
  if (!org || !canManageOrganization(org.access)) forbidden();

  const raw = formData.get("directory_enabled");
  if (raw !== null && raw !== "on") return { message: FAILED };
  const enabled = raw === "on";

  const supabase = await createClient();
  const { data: current } = await supabase.from("organizations").select("settings").eq("id", org.id).maybeSingle();
  if (!current) return { message: FAILED };

  const before = current.settings.directory_enabled === true;
  const { data: updated, error } = await supabase
    .from("organizations")
    .update({ settings: { ...current.settings, directory_enabled: enabled } })
    .eq("id", org.id)
    .select("id")
    .maybeSingle();
  if (error || !updated) return { message: FAILED };

  const { error: auditError } = await supabase.rpc("log_audit", {
    org_id: org.id,
    action: "organization.update_directory",
    target_table: "organizations",
    target_id: org.id,
    before: { directory_enabled: before },
    after: { directory_enabled: enabled },
  });
  if (auditError) console.error("audit organization.update_directory failed", auditError.code);

  revalidatePath(`/o/${org.slug}`, "layout");
  revalidatePath("/directory");
  revalidatePath("/", "layout");
  redirect(`/o/${org.slug}/settings?saved=directory`);
}
