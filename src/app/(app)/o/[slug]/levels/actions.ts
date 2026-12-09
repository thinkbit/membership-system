"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canManageLevels,
  isLevelInUseError,
  isLevelNameTakenError,
  parseLevelInput,
  type LevelFieldErrors,
} from "@/lib/domain/membership-level";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export type LevelFormValues = {
  name: string;
  description: string;
  dues: string;
  period: string;
  approval: string;
  active: boolean;
};

export type LevelFormState = {
  errors?: LevelFieldErrors;
  message?: string;
  values?: LevelFormValues;
};

const FORBIDDEN_MESSAGE = "Only owners and admins can change membership levels.";
const levelIdSchema = z.uuid();

/**
 * Resolves the org and checks the caller is an owner or admin of it. Server actions are plain
 * POST endpoints, so this runs on every write; RLS (membership_levels_*_managers) is the backstop.
 */
async function getManagedOrg(slug: string): Promise<{ org: OrgSummary } | { message: string }> {
  await requireUser();
  const org = await getOrganizationBySlug(slug);
  if (!org || !canManageLevels(org.access)) return { message: FORBIDDEN_MESSAGE };
  return { org };
}

function readValues(formData: FormData): LevelFormValues {
  return {
    name: formData.get("name")?.toString() ?? "",
    description: formData.get("description")?.toString() ?? "",
    dues: formData.get("dues")?.toString() ?? "",
    period: formData.get("period")?.toString() ?? "",
    approval: formData.get("approval")?.toString() ?? "",
    active: formData.get("active") === "on",
  };
}

function revalidateLevelPages(slug: string) {
  revalidatePath(`/o/${slug}/levels`);
  revalidatePath(`/o/${slug}`);
  revalidatePath(`/apply/${slug}`);
}

/** Best effort: a failed audit write must not undo a saved level, but it is logged on the server. */
async function audit(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  action: string,
  targetId: string,
  before: Json | null,
  after: Json | null,
) {
  const { error } = await supabase.rpc("log_audit", {
    org_id: orgId,
    action,
    target_table: "membership_levels",
    target_id: targetId,
    before,
    after,
  });
  if (error) console.error(`audit ${action} failed`, error.code);
}

/**
 * Creates (levelId = null) or updates a level. Validates on the server, converts dues to
 * centavos, then returns to the level list.
 */
export async function saveLevel(
  slug: string,
  levelId: string | null,
  _prev: LevelFormState,
  formData: FormData,
): Promise<LevelFormState> {
  const values = readValues(formData);
  const access = await getManagedOrg(slug);
  if ("message" in access) return { message: access.message, values };
  const { org } = access;

  if (levelId !== null && !levelIdSchema.safeParse(levelId).success) {
    return { message: "That level no longer exists.", values };
  }

  const parsed = parseLevelInput({
    name: values.name,
    description: values.description,
    dues: values.dues,
    period: values.period,
    approval: values.approval,
    active: values.active,
  });
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();

  if (levelId === null) {
    const { data, error } = await supabase
      .from("membership_levels")
      .insert({ ...parsed.data, org_id: org.id })
      .select("id")
      .single();
    if (isLevelNameTakenError(error)) {
      return { errors: { name: "A level with this name already exists." }, values };
    }
    if (error || !data) return { message: "We could not save the level. Please try again.", values };
    await audit(supabase, org.id, "membership_level.create", data.id, null, parsed.data);
  } else {
    const { data: before } = await supabase
      .from("membership_levels")
      .select("name, description, dues_centavos, period, approval, active")
      .eq("org_id", org.id)
      .eq("id", levelId)
      .maybeSingle();
    if (!before) return { message: "That level no longer exists.", values };

    const { data, error } = await supabase
      .from("membership_levels")
      .update(parsed.data)
      .eq("org_id", org.id)
      .eq("id", levelId)
      .select("id")
      .maybeSingle();
    if (isLevelNameTakenError(error)) {
      return { errors: { name: "A level with this name already exists." }, values };
    }
    // RLS filters a denied update to zero rows instead of raising an error.
    if (error || !data) return { message: "We could not save the level. Please try again.", values };
    await audit(supabase, org.id, "membership_level.update", levelId, before, parsed.data);
  }

  revalidateLevelPages(slug);
  redirect(`/o/${slug}/levels?saved=${levelId === null ? "created" : "updated"}`);
}

export type DeleteLevelState = { message?: string };

/** Deletes a level nobody uses yet. Levels with members or applications must be deactivated instead. */
export async function deleteLevel(slug: string, levelId: string): Promise<DeleteLevelState> {
  const access = await getManagedOrg(slug);
  if ("message" in access) return { message: access.message };
  const { org } = access;
  if (!levelIdSchema.safeParse(levelId).success) return { message: "That level no longer exists." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("membership_levels")
    .delete()
    .eq("org_id", org.id)
    .eq("id", levelId)
    .select("id, name, dues_centavos, period, approval, active")
    .maybeSingle();
  if (isLevelInUseError(error)) {
    return { message: "Members or applications use this level. Untick Active to hide it instead." };
  }
  if (error || !data) return { message: "We could not delete the level. Please try again." };
  await audit(supabase, org.id, "membership_level.delete", levelId, data, null);

  revalidateLevelPages(slug);
  redirect(`/o/${slug}/levels?saved=deleted`);
}
