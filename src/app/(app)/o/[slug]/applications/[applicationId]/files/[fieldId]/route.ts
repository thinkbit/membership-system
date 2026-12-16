import { forbidden, notFound } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { canReviewApplications } from "@/lib/domain/application-review";
import { CUSTOM_FIELD_FILES_BUCKET, parseApplicationFilePath } from "@/lib/domain/custom-field";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

/** How long the download link this route redirects to stays valid. */
const SIGNED_URL_SECONDS = 60;

/**
 * Opens a file an applicant uploaded on the join page (MEM-04-5). Owners and admins of the org
 * only: everyone else gets 403 (signed-out callers go to /login, officers without 2FA to the 2FA
 * step). The file path is read from the application's own answer and must be that application's
 * path for this field, so a crafted URL cannot reach another org's or another application's file.
 * The response is a redirect to a short-lived signed download link; Storage RLS
 * (custom_field_files_select_application_managers) checks the caller again when it is signed.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/o/[slug]/applications/[applicationId]/files/[fieldId]">) {
  const { slug, applicationId, fieldId } = await ctx.params;
  await requireUser();
  const org = await getOrganizationBySlug(slug);
  if (!org || !canReviewApplications(org.access)) forbidden();
  if (!z.uuid().safeParse(applicationId).success || !z.uuid().safeParse(fieldId).success) notFound();

  const supabase = await createClient();
  const { data: application } = await supabase
    .from("applications")
    .select("answers")
    .eq("org_id", org.id)
    .eq("id", applicationId)
    .maybeSingle();
  const answers = application?.answers;
  const path =
    answers && typeof answers === "object" && !Array.isArray(answers) && Object.hasOwn(answers, fieldId)
      ? answers[fieldId]
      : undefined;
  const parts = parseApplicationFilePath(path);
  if (!parts || parts.orgId !== org.id || parts.applicationId !== applicationId || parts.fieldId !== fieldId) notFound();

  const { data: signed, error } = await supabase.storage
    .from(CUSTOM_FIELD_FILES_BUCKET)
    .createSignedUrl(path as string, SIGNED_URL_SECONDS, { download: true });
  // The upload may have failed after the application was saved.
  if (error || !signed) notFound();

  const response = NextResponse.redirect(signed.signedUrl, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
