"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/session";
import { parseDirectoryChoices, type DirectoryFieldKey } from "@/lib/domain/member-directory";
import { isUuid } from "@/lib/domain/member-portal";
import { getMyDirectorySettings } from "@/lib/member-directory";
import { createClient } from "@/lib/supabase/server";

export type DirectorySettingsState = {
  message?: string;
  saved?: boolean;
  /** What was saved, so the form shows it after re-mounting. */
  values?: { optIn: boolean; fields: DirectoryFieldKey[] };
};

const FAILED = "We could not save your directory settings. Please try again.";

/**
 * Saves the member's own directory opt-in and field choices (MEM-08-5). A public POST endpoint, so
 * it checks everything itself: signed in, the membership is the caller's own (profile_id), and
 * every field is one this org offers. The update also filters on profile_id; RLS and the
 * members_guard_update trigger are the backstop.
 */
export async function saveDirectorySettings(
  memberId: string,
  _prev: DirectorySettingsState,
  formData: FormData,
): Promise<DirectorySettingsState> {
  const user = await requireUser();
  if (!isUuid(memberId)) return { message: FAILED };

  let settings;
  try {
    settings = await getMyDirectorySettings(memberId);
  } catch {
    return { message: FAILED };
  }
  if (!settings) return { message: "This membership is not linked to your account." };

  const parsed = parseDirectoryChoices(
    { optIn: formData.get("opt_in"), fields: formData.getAll("fields") },
    settings.options,
  );
  if (!parsed.ok) return { message: parsed.message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .update({ directory_opt_in: parsed.data.optIn, directory_fields: parsed.data.fields })
    .eq("id", settings.membership.memberId)
    .eq("profile_id", user.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { message: FAILED };

  revalidatePath(`/memberships/${settings.membership.memberId}`, "layout");
  revalidatePath(`/o/${settings.membership.orgSlug}/directory`);
  return { saved: true, values: parsed.data };
}
