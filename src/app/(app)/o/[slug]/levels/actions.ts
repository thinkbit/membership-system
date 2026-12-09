"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canManageLevels,
  findLevelWithName,
  isLevelNameTakenError,
  levelNameTakenMessage,
  maxBelowSeatsMessage,
  moveLevelId,
  parseLevelInput,
  type LevelFieldErrors,
} from "@/lib/domain/membership-level";
import { getLevelSeatCounts, getOrgLevels, type Level } from "@/lib/levels";
import { getOrganizationBySlug, type OrgSummary } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export type LevelFormValues = {
  name: string;
  description: string;
  dues: string;
  period: string;
  approval: string;
  maxMembers: string;
};

export type LevelFormState = {
  errors?: LevelFieldErrors;
  message?: string;
  values?: LevelFormValues;
};

const MISSING_MESSAGE = "That level no longer exists.";
const INVALID_REQUEST_MESSAGE = "That request was not valid. Reload the page and try again.";

/*
 * Server actions are public POST endpoints, and arguments passed with .bind() on the client are
 * sent back by the browser, so every argument is untrusted: check its type here, never in the UI.
 */
const slugArgSchema = z.string();
const levelIdSchema = z.uuid();
const archiveArgSchema = z.boolean();
const directionSchema = z.enum(["up", "down"]);

/**
 * Resolves the org and checks the caller is an owner or admin of it. Runs first in every write
 * action. Signed-out callers go to /login; everyone else who is not an owner or admin of this org
 * (treasurer, member, platform admin, outsider, unknown or malformed slug) gets HTTP 403 from
 * forbidden(), and nothing is written. RLS (membership_levels_*_managers) is the backstop.
 * The org id always comes from this lookup, never from the request.
 */
async function requireLevelManager(slug: unknown): Promise<OrgSummary> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canManageLevels(org.access)) forbidden();
  return org;
}

/** Every level of the org (archived included), or null when they cannot be read. */
async function loadAllLevels(orgId: string): Promise<Level[] | null> {
  try {
    return await getOrgLevels(orgId);
  } catch {
    return null;
  }
}

function readValues(formData: FormData): LevelFormValues {
  return {
    name: formData.get("name")?.toString() ?? "",
    description: formData.get("description")?.toString() ?? "",
    dues: formData.get("dues")?.toString() ?? "",
    period: formData.get("period")?.toString() ?? "",
    approval: formData.get("approval")?.toString() ?? "",
    maxMembers: formData.get("maxMembers")?.toString() ?? "",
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

function auditSnapshot(level: Level): Json {
  return {
    name: level.name,
    description: level.description,
    dues_centavos: level.dues_centavos,
    period: level.period,
    approval: level.approval,
    max_members: level.max_members,
    active: level.active,
  };
}

/**
 * Creates (levelId = null) or updates a level. Validates every field on the server, refuses a
 * duplicate name in the org (any case, archived levels included) and a maximum below the
 * members already on the level, then returns to the level list.
 */
export async function saveLevel(
  slug: string,
  levelId: string | null,
  _prev: LevelFormState,
  formData: FormData,
): Promise<LevelFormState> {
  const org = await requireLevelManager(slug);
  if (!(formData instanceof FormData)) return { message: INVALID_REQUEST_MESSAGE };
  const values = readValues(formData);

  if (levelId !== null && !levelIdSchema.safeParse(levelId).success) {
    return { message: MISSING_MESSAGE, values };
  }

  const parsed = parseLevelInput(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const levels = await loadAllLevels(org.id);
  if (!levels) return { message: "We could not check the existing levels. Please try again.", values };

  const before = levelId === null ? null : levels.find((level) => level.id === levelId);
  if (before === undefined) return { message: MISSING_MESSAGE, values };

  const errors: LevelFieldErrors = {};
  const sameName = findLevelWithName(levels, parsed.data.name, levelId);
  if (sameName) errors.name = levelNameTakenMessage(sameName);

  if (before && parsed.data.max_members !== null) {
    let seats: number | undefined;
    try {
      seats = (await getLevelSeatCounts(org.id, [before.id])).get(before.id);
    } catch {
      return { message: "We could not count the members on this level. Please try again.", values };
    }
    if (seats !== undefined && parsed.data.max_members < seats) errors.maxMembers = maxBelowSeatsMessage(seats);
  }
  if (Object.keys(errors).length > 0) return { errors, values };

  const supabase = await createClient();
  const nameTaken = { errors: { name: `A level named "${parsed.data.name}" already exists in this organization.` }, values };

  if (before === null) {
    // New levels go to the end of the list; officers move them from there.
    const sortOrder = levels.reduce((max, level) => Math.max(max, level.sort_order), 0) + 1;
    const { data, error } = await supabase
      .from("membership_levels")
      .insert({ ...parsed.data, org_id: org.id, sort_order: sortOrder, active: true })
      .select("id")
      .single();
    if (isLevelNameTakenError(error)) return nameTaken;
    if (error || !data) return { message: "We could not save the level. Please try again.", values };
    await audit(supabase, org.id, "membership_level.create", data.id, null, { ...parsed.data, active: true });
  } else {
    const { data, error } = await supabase
      .from("membership_levels")
      .update(parsed.data)
      .eq("org_id", org.id)
      .eq("id", before.id)
      .select("id")
      .maybeSingle();
    if (isLevelNameTakenError(error)) return nameTaken;
    // RLS filters a denied update to zero rows instead of raising an error.
    if (error || !data) return { message: "We could not save the level. Please try again.", values };
    await audit(supabase, org.id, "membership_level.update", before.id, auditSnapshot(before), parsed.data);
  }

  revalidateLevelPages(org.slug);
  redirect(`/o/${org.slug}/levels?saved=${before === null ? "created" : "updated"}`);
}

export type ArchiveLevelState = { message?: string };

/**
 * Archives (archive = true) or restores a level. Archived levels disappear from the join page and
 * level pickers; members already on them keep them. Levels are never deleted.
 */
export async function setLevelArchived(
  slug: string,
  levelId: string,
  archive: boolean,
): Promise<ArchiveLevelState> {
  const org = await requireLevelManager(slug);
  // A crafted request could send "false" (a truthy string) and archive instead of restore.
  if (!archiveArgSchema.safeParse(archive).success) return { message: INVALID_REQUEST_MESSAGE };
  if (!levelIdSchema.safeParse(levelId).success) return { message: MISSING_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("membership_levels")
    .update({ active: !archive })
    .eq("org_id", org.id)
    .eq("id", levelId)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    return { message: `We could not ${archive ? "archive" : "restore"} the level. Please try again.` };
  }
  await audit(
    supabase,
    org.id,
    archive ? "membership_level.archive" : "membership_level.restore",
    levelId,
    { active: archive },
    { active: !archive },
  );

  revalidateLevelPages(org.slug);
  redirect(`/o/${org.slug}/levels?saved=${archive ? "archived" : "restored"}`);
}

/**
 * Moves an active level one place up or down in the join page order. Archived levels keep their
 * place at the end. The whole order is written in one statement by set_level_order().
 */
export async function moveLevel(slug: string, levelId: string, direction: string): Promise<void> {
  const org = await requireLevelManager(slug);
  const listPath = `/o/${org.slug}/levels`;
  const dir = directionSchema.safeParse(direction);
  if (!dir.success || !levelIdSchema.safeParse(levelId).success) redirect(`${listPath}?error=order`);

  const levels = await loadAllLevels(org.id);
  if (!levels) redirect(`${listPath}?error=order`);

  const activeIds = levels.filter((level) => level.active).map((level) => level.id);
  const archivedIds = levels.filter((level) => !level.active).map((level) => level.id);
  const nextActive = moveLevelId(activeIds, levelId, dir.data);
  // Already first or last: nothing to write.
  if (!nextActive) redirect(listPath);

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_level_order", {
    org: org.id,
    level_ids: [...nextActive, ...archivedIds],
  });
  if (error) redirect(`${listPath}?error=order`);
  await audit(
    supabase,
    org.id,
    "membership_level.reorder",
    levelId,
    { order: activeIds },
    { order: nextActive },
  );

  revalidateLevelPages(org.slug);
  redirect(`${listPath}?saved=moved`);
}
