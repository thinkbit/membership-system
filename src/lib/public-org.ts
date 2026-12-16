import { cache } from "react";

import { slugSchema } from "@/lib/domain/organization";
import { createClient } from "@/lib/supabase/server";

export type PublicOrgLanding = {
  slug: string;
  name: string;
  logoPath: string | null;
  primaryColor: string | null;
};

/**
 * What a signed-out visitor may see of an org: name, logo and brand colour, read through the
 * `public_organizations` view. Never member, finance or officer data. Null for a malformed or
 * unknown slug (callers show a 404).
 */
export const getPublicOrganization = cache(async (slug: string): Promise<PublicOrgLanding | null> => {
  if (!slugSchema.safeParse(slug).success) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("public_organizations")
    .select("slug, name, logo_path, primary_color")
    .eq("slug", slug)
    .maybeSingle();
  if (!data?.slug || !data.name) return null;
  return { slug: data.slug, name: data.name, logoPath: data.logo_path, primaryColor: data.primary_color };
});
