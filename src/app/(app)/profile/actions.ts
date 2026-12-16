"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/session";
import {
  MEMBER_PHOTO_BUCKET,
  memberPhotoPath,
  parseProfile,
  validatePhotoFile,
  type ProfileFieldErrors,
} from "@/lib/domain/member-portal";
import { sniffImageType } from "@/lib/domain/organization-settings";
import { createClient } from "@/lib/supabase/server";

/*
 * Profile server actions (MEM-08). Server actions are public POST endpoints: each one checks the
 * session, validates every field with zod and only ever writes the caller's own profile row and
 * own member-photos folder. RLS (profiles_update_own, member-photos policies) and the
 * profiles_guard_write trigger are the backstop.
 */

const GENERIC_ERROR = "We could not save your changes. Please try again.";

function refreshPortal() {
  revalidatePath("/");
  revalidatePath("/profile");
}

// ---------------------------------------------------------------------------------------------
// Display name + phone
// ---------------------------------------------------------------------------------------------

export type ProfileValues = { display_name: string; phone: string };

export type ProfileState = {
  errors?: ProfileFieldErrors;
  message?: string;
  saved?: boolean;
  values?: ProfileValues;
};

export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const user = await requireUser();
  const values: ProfileValues = {
    display_name: formData.get("display_name")?.toString() ?? "",
    phone: formData.get("phone")?.toString() ?? "",
  };

  const parsed = parseProfile(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.display_name, phone: parsed.data.phone })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();

  // 23514: the DB phone/name check disagreed with ours; show it on the phone field.
  if (error?.code === "23514") {
    return { errors: { phone: "Enter a phone number such as 0917 123 4567 or +63 917 123 4567." }, values };
  }
  if (error || !data) return { message: GENERIC_ERROR, values };

  refreshPortal();
  return {
    saved: true,
    values: { display_name: parsed.data.display_name, phone: parsed.data.phone ?? "" },
  };
}

// ---------------------------------------------------------------------------------------------
// Photo
// ---------------------------------------------------------------------------------------------

export type PhotoState = { error?: string; message?: string; saved?: "uploaded" | "removed" };

/**
 * Uploads a new profile photo (or removes it with intent=remove). The photo is stored in
 * member-photos under the caller's own member row, <org_id>/<member_id>/<uuid>.<ext>, because the
 * storage policies only let a member write their own folder. Nothing from the form chooses the
 * folder: the member row is looked up from the session.
 */
export async function updateProfilePhoto(_prev: PhotoState, formData: FormData): Promise<PhotoState> {
  const user = await requireUser();
  const supabase = await createClient();

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("photo_path")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || !profile) return { message: GENERIC_ERROR };
  const previousPath = profile.photo_path;

  if (formData.get("intent") === "remove") {
    if (!previousPath) return { saved: "removed" };
    const { data, error } = await supabase
      .from("profiles")
      .update({ photo_path: null })
      .eq("id", user.id)
      .select("id")
      .maybeSingle();
    if (error || !data) return { message: GENERIC_ERROR };
    await supabase.storage.from(MEMBER_PHOTO_BUCKET).remove([previousPath]); // best effort
    refreshPortal();
    return { saved: "removed" };
  }

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo to upload." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = validatePhotoFile(file, bytes);
  if (problem) return { error: problem };
  const mime = sniffImageType(bytes);
  if (!mime) return { error: "Upload a JPG, PNG or WebP image." };

  // The caller's own member row (oldest first). Officers without a membership have no folder.
  const { data: member, error: memberError } = await supabase
    .from("members")
    .select("id, org_id")
    .eq("profile_id", user.id)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (memberError) return { message: GENERIC_ERROR };
  if (!member) return { error: "You can add a photo once a membership is linked to your account." };

  const newPath = memberPhotoPath(member.org_id, member.id, randomUUID(), mime);
  const { error: uploadError } = await supabase.storage
    .from(MEMBER_PHOTO_BUCKET)
    .upload(newPath, bytes, { contentType: mime, upsert: false });
  if (uploadError) return { message: "We could not upload the photo. Please try again." };

  const { data: updated, error } = await supabase
    .from("profiles")
    .update({ photo_path: newPath })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();
  if (error || !updated) {
    await supabase.storage.from(MEMBER_PHOTO_BUCKET).remove([newPath]);
    return { message: GENERIC_ERROR };
  }

  if (previousPath && previousPath !== newPath) {
    await supabase.storage.from(MEMBER_PHOTO_BUCKET).remove([previousPath]); // best effort
  }

  refreshPortal();
  return { saved: "uploaded" };
}
