import { cache } from "react";

import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

export const ORG_LOGO_BUCKET = "org-logos";

/** How long a logo link works. Pages are rendered per request, so each view gets a fresh one. */
export const ORG_LOGO_URL_SECONDS = 60 * 60;

/**
 * Short-lived signed URL of an org logo, or null when the org has no logo or the link cannot be
 * made (the banner then shows the org's initials).
 *
 * MEM-SEC: bucket `org-logos` is private. Storage RLS lets anyone sign only an org's CURRENT logo
 * (membership.is_current_org_logo), so the public pages still show it, but nobody can list the
 * bucket or open replaced logos. Objects live at <org_id>/<file>.
 */
export const getOrgLogoUrl = cache(async (logoPath: string | null | undefined): Promise<string | null> => {
  if (!logoPath) return null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.storage.from(ORG_LOGO_BUCKET).createSignedUrl(logoPath, ORG_LOGO_URL_SECONDS);
    if (error || !data?.signedUrl) {
      logError("org logo signed URL failed", error);
      return null;
    }
    return data.signedUrl;
  } catch (error) {
    logError("org logo signed URL failed", error);
    return null;
  }
});
