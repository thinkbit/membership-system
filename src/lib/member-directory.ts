import { cache } from "react";

import { requireUser } from "@/lib/auth/session";
import {
  currentChoices,
  directoryFieldOptions,
  parseDirectoryPage,
  type DirectoryFieldKey,
  type DirectoryFieldOption,
  type DirectoryPage,
  type DirectoryQuery,
} from "@/lib/domain/member-directory";
import { isInGoodStanding } from "@/lib/domain/member-status";
import { getMyPortalMembership, type PortalMembership } from "@/lib/member-portal";
import { getPublicOrganization, type PublicOrgLanding } from "@/lib/public-org";
import { createClient } from "@/lib/supabase/server";

/**
 * Member directory data (MEM-08-5). Other members' rows are never read directly (RLS lets a member
 * read only their own row): the lists come from the SECURITY DEFINER functions member_directory()
 * and public_directory(), which return only opted-in members in good standing and only the values
 * each of them chose. The caller's own choices are read and written on their own member row.
 */

export class DirectoryLoadError extends Error {
  constructor(what: string) {
    super(`Could not load ${what}.`);
    this.name = "DirectoryLoadError";
  }
}

/** Fields a member of this org can choose. custom_fields is readable by everyone (join form). */
export const getDirectoryFieldOptions = cache(async (orgId: string): Promise<DirectoryFieldOption[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("custom_fields")
    .select("id, label, field_type, show_in_directory, sort_order")
    .eq("org_id", orgId)
    .order("sort_order", { ascending: true })
    .order("label", { ascending: true });
  if (error) throw new DirectoryLoadError("the directory fields");
  return directoryFieldOptions(
    (data ?? []).map((f) => ({ id: f.id, label: f.label, fieldType: f.field_type, showInDirectory: f.show_in_directory })),
  );
});

export type MyDirectorySettings = {
  membership: PortalMembership;
  optIn: boolean;
  /** Stored choices that are still offered, in the order of `options`. */
  fields: DirectoryFieldKey[];
  options: DirectoryFieldOption[];
};

/** The caller's own directory choices for one membership, or null when it is not theirs (404). */
export const getMyDirectorySettings = cache(async (memberId: string): Promise<MyDirectorySettings | null> => {
  const membership = await getMyPortalMembership(memberId);
  if (!membership) return null;
  const user = await requireUser();
  const supabase = await createClient();
  const [row, options] = await Promise.all([
    supabase
      .from("members")
      .select("directory_opt_in, directory_fields")
      .eq("id", membership.memberId)
      .eq("profile_id", user.id)
      .maybeSingle(),
    getDirectoryFieldOptions(membership.orgId),
  ]);
  if (row.error) throw new DirectoryLoadError("your directory settings");
  if (!row.data) return null;
  return {
    membership,
    optIn: row.data.directory_opt_in,
    fields: currentChoices(row.data.directory_fields ?? [], options),
    options,
  };
});

export type MemberDirectoryView =
  | { kind: "off" }
  | { kind: "not_in_good_standing" }
  | { kind: "ok"; page: DirectoryPage };

/**
 * The members-only directory of one of the caller's memberships (check ownership first with
 * getMyPortalMembership). Off when the org has not turned it on; only members in good standing
 * may open it (the function enforces the same and answers 42501 otherwise).
 */
export async function getMemberDirectory(membership: PortalMembership, query: DirectoryQuery): Promise<MemberDirectoryView> {
  if (!membership.directoryEnabled) return { kind: "off" };
  if (!isInGoodStanding(membership.summary.status)) return { kind: "not_in_good_standing" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("member_directory", {
    org_id: membership.orgId,
    search: query.search || null,
    level_id: query.levelId,
    batch: query.batch || null,
    page: query.page,
  });
  if (error) {
    if (error.code === "42501") return { kind: "not_in_good_standing" };
    throw new DirectoryLoadError("the member directory");
  }
  if (data === null) return { kind: "off" };
  return { kind: "ok", page: parseDirectoryPage(data, { includeContact: true }) };
}

/** The public directory of an org, or null when the slug is unknown or the org has it off (404). */
export async function getPublicDirectory(
  slug: string,
  query: DirectoryQuery,
): Promise<{ org: PublicOrgLanding; page: DirectoryPage } | null> {
  const org = await getPublicOrganization(slug);
  if (!org) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("public_directory", {
    org_slug: org.slug,
    search: query.search || null,
    level_id: query.levelId,
    batch: query.batch || null,
    page: query.page,
  });
  if (error) throw new DirectoryLoadError("the member directory");
  if (data === null) return null;
  return { org, page: parseDirectoryPage(data, { includeContact: false }) };
}

export type PublicDirectoryOrg = { slug: string; name: string };

/** Orgs that have turned their directory on, for the public /directory page. */
export async function getPublicDirectoryOrgs(): Promise<PublicDirectoryOrg[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("public_organizations")
    .select("slug, name")
    .eq("directory_enabled", true)
    .order("name", { ascending: true })
    .limit(200);
  if (error) throw new DirectoryLoadError("the club list");
  return (data ?? []).flatMap((o) => (o.slug && o.name ? [{ slug: o.slug, name: o.name }] : []));
}
