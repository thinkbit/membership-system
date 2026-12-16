import { getSupabaseEnv } from "@/lib/env";

export const ORG_LOGO_BUCKET = "org-logos";

/**
 * Public URL of an org logo (bucket `org-logos` is public, objects live at <org_id>/<file>).
 * Returns null when the org has no logo. No network call: the URL is built from the project URL.
 */
export function getOrgLogoUrl(logoPath: string | null | undefined): string | null {
  if (!logoPath) return null;
  const { url } = getSupabaseEnv();
  const encoded = logoPath.split("/").map(encodeURIComponent).join("/");
  return `${url.replace(/\/+$/, "")}/storage/v1/object/public/${ORG_LOGO_BUCKET}/${encoded}`;
}
