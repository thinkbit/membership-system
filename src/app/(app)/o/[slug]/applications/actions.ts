"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import { canReviewApplications, parseDecisionResult, parseReviewInput, reviewErrorMessage, type ReviewFieldErrors } from "@/lib/domain/application-review";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type ReviewFormState = {
  errors?: ReviewFieldErrors;
  message?: string;
  notes?: string;
};

/*
 * Server actions are public POST endpoints, and arguments bound with .bind() come back from the
 * browser, so every argument is untrusted and checked here.
 */
const slugArgSchema = z.string();
const applicationIdSchema = z.uuid();

/**
 * Approves or rejects one submitted application of the org (owners and admins only).
 *
 * Signed-out callers go to /login; anyone who is not an owner or admin of this org gets HTTP 403
 * and nothing is written. The org id comes from the slug lookup, never from the request, and the
 * application must belong to it. membership.review_application() then does everything in one
 * transaction (member + member number + first invoice, or the rejection note; the outbox email;
 * the audit row) and checks the role again. On success the queue reloads with a confirmation.
 */
export async function reviewApplication(
  slug: unknown,
  applicationId: unknown,
  _prev: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canReviewApplications(org.access)) forbidden();

  const notes = typeof formData?.get === "function" ? (formData.get("notes")?.toString() ?? "") : "";
  const id = applicationIdSchema.safeParse(applicationId);
  if (!id.success || !(formData instanceof FormData)) {
    return { message: "That request was not valid. Reload the page and try again.", notes };
  }

  const parsed = parseReviewInput({
    decision: formData.get("decision") ?? undefined,
    notes: formData.get("notes") ?? undefined,
  });
  if (!parsed.ok) return { errors: parsed.errors, notes };

  const supabase = await createClient();
  const { data: application, error: loadError } = await supabase
    .from("applications")
    .select("id, status")
    .eq("org_id", org.id)
    .eq("id", id.data)
    .maybeSingle();
  if (loadError) return { message: "We could not load the application. Please try again.", notes };
  if (!application) return { message: "That application no longer exists.", notes };
  if (application.status !== "submitted") return { message: reviewErrorMessage({ code: "AP001" }), notes };

  const { data, error } = await supabase.rpc("review_application", {
    application: application.id,
    decision: parsed.data.decision,
    notes: parsed.data.notes,
  });
  if (error) {
    if (!["AP001", "AP002", "AP003", "ML001", "ML002", "23505", "42501"].includes(error.code)) {
      console.error("review application failed", error.code);
    }
    return { message: reviewErrorMessage(error), notes };
  }
  if (!parseDecisionResult(data)) console.error("review application: unexpected result shape");

  revalidatePath(`/o/${org.slug}/applications`);
  revalidatePath(`/o/${org.slug}/members`);
  redirect(`/o/${org.slug}/applications?decided=${application.id}`);
}
