import { cache } from "react";

import { slugSchema } from "@/lib/domain/organization";
import { createClient } from "@/lib/supabase/server";
import type { Tables, Views } from "@/lib/supabase/types";

export type Level = Pick<
  Tables<"membership_levels">,
  "id" | "org_id" | "name" | "description" | "dues_centavos" | "period" | "approval" | "active" | "sort_order"
>;

const LEVEL_COLUMNS = "id, org_id, name, description, dues_centavos, period, approval, active, sort_order";

/**
 * Levels of one org, in display order. RLS decides what the caller may read; pass
 * `activeOnly` for members and public pages so inactive levels never show there.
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
  const { data } = await query;
  return data ?? [];
}

export async function getOrgLevel(orgId: string, levelId: string): Promise<Level | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("membership_levels")
    .select(LEVEL_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", levelId)
    .maybeSingle();
  return data;
}

export type PublicOrg = Pick<Views<"public_organizations">, "id" | "slug" | "name">;

/**
 * Public join page data: the org's public fields and its ACTIVE levels only. The explicit
 * `active = true` filter matters for signed-in officers, whose RLS lets them read inactive levels.
 */
export const getPublicJoinData = cache(
  async (slug: string): Promise<{ org: PublicOrg; levels: Level[] } | null> => {
    if (!slugSchema.safeParse(slug).success) return null;
    const supabase = await createClient();
    const { data: org } = await supabase
      .from("public_organizations")
      .select("id, slug, name")
      .eq("slug", slug)
      .maybeSingle();
    if (!org?.id || !org.slug || !org.name) return null;
    const levels = await getOrgLevels(org.id, { activeOnly: true });
    return { org: { id: org.id, slug: org.slug, name: org.name }, levels };
  },
);
