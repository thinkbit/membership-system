import { cache } from "react";

import { LEVEL_SEAT_STATUSES } from "@/lib/domain/membership-level";
import { slugSchema } from "@/lib/domain/organization";
import { createClient } from "@/lib/supabase/server";
import type { Tables, Views } from "@/lib/supabase/types";

export type Level = Pick<
  Tables<"membership_levels">,
  | "id"
  | "org_id"
  | "name"
  | "description"
  | "dues_centavos"
  | "period"
  | "approval"
  | "max_members"
  | "active"
  | "sort_order"
>;

const LEVEL_COLUMNS =
  "id, org_id, name, description, dues_centavos, period, approval, max_members, active, sort_order";

/** Thrown when levels cannot be read (network or database error). Pages show an error state. */
export class LevelsLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load membership levels.");
    this.name = "LevelsLoadError";
  }
}

/**
 * Levels of one org, in the order officers set (`sort_order`, then name). `active = false` means
 * archived. RLS decides what the caller may read; pass `activeOnly` for members, public pages and
 * level pickers so archived levels never show there. Throws LevelsLoadError on failure.
 */
export async function getOrgLevels(orgId: string, { activeOnly = false } = {}): Promise<Level[]> {
  const supabase = await createClient();
  let query = supabase
    .from("membership_levels")
    .select(LEVEL_COLUMNS)
    .eq("org_id", orgId)
    .order("sort_order")
    .order("name");
  if (activeOnly) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) throw new LevelsLoadError(error.code);
  return data ?? [];
}

/**
 * Levels a member can be put on: every level that is not archived, in display order. Use this
 * for any level picker (apply form, add member, change level).
 */
export function getSelectableLevels(orgId: string): Promise<Level[]> {
  return getOrgLevels(orgId, { activeOnly: true });
}

/** One level of the org, or null when it does not exist (or RLS hides it). Throws on failure. */
export async function getOrgLevel(orgId: string, levelId: string): Promise<Level | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("membership_levels")
    .select(LEVEL_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", levelId)
    .maybeSingle();
  if (error) throw new LevelsLoadError(error.code);
  return data;
}

/**
 * Members holding a seat (see LEVEL_SEAT_STATUSES) on each given level, for officers. Uses one
 * head-only count per level, so it never downloads member rows. Throws on failure.
 */
export async function getLevelSeatCounts(orgId: string, levelIds: readonly string[]): Promise<Map<string, number>> {
  const supabase = await createClient();
  const results = await Promise.all(
    levelIds.map(async (levelId) => {
      const { count, error } = await supabase
        .from("members")
        .select("id", { count: "exact", head: true })
        .eq("org_id", orgId)
        .eq("level_id", levelId)
        .in("status", [...LEVEL_SEAT_STATUSES]);
      if (error) throw new LevelsLoadError(error.code);
      return [levelId, count ?? 0] as const;
    }),
  );
  return new Map(results);
}

export type PublicOrg = Pick<Views<"public_organizations">, "id" | "slug" | "name" | "membership_year">;

/**
 * Public join page data: the org's public fields and its ACTIVE (not archived) levels only, in
 * the officers' order. The explicit `active = true` filter matters for signed-in officers, whose
 * RLS lets them read archived levels. Returns null for an unknown org; throws LevelsLoadError
 * when the database cannot be reached.
 */
export const getPublicJoinData = cache(
  async (slug: string): Promise<{ org: PublicOrg; levels: Level[] } | null> => {
    if (!slugSchema.safeParse(slug).success) return null;
    const supabase = await createClient();
    const { data: org, error } = await supabase
      .from("public_organizations")
      .select("id, slug, name, membership_year")
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw new LevelsLoadError(error.code);
    if (!org?.id || !org.slug || !org.name) return null;
    const levels = await getOrgLevels(org.id, { activeOnly: true });
    const membershipYear = org.membership_year === "anniversary" ? "anniversary" : "calendar";
    return { org: { id: org.id, slug: org.slug, name: org.name, membership_year: membershipYear }, levels };
  },
);
