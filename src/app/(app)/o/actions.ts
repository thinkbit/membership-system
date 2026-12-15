"use server";

import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import {
  isOrgLimitError,
  isSlugTakenError,
  MAX_ORGS_PER_USER,
  parseCreateOrganization,
  type OrganizationFieldErrors,
} from "@/lib/domain/organization";
import { createClient } from "@/lib/supabase/server";

export type CreateOrganizationState = {
  errors?: OrganizationFieldErrors;
  message?: string;
  values?: { name: string; slug: string };
};

/**
 * Creates an organization owned by the signed-in user, then continues the setup wizard (step 2 of 4).
 * Validation runs on the server; membership.create_organization() inserts the org and the
 * owner row in one transaction, so a rejected request never leaves a half-created org.
 */
export async function createOrganization(
  _prev: CreateOrganizationState,
  formData: FormData,
): Promise<CreateOrganizationState> {
  await requireUser();

  const values = {
    name: formData.get("name")?.toString() ?? "",
    slug: formData.get("slug")?.toString() ?? "",
  };
  const parsed = parseCreateOrganization(values);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_organization", {
    org_slug: parsed.data.slug,
    org_name: parsed.data.name,
  });

  if (isSlugTakenError(error)) {
    return { errors: { slug: "This web address is already taken. Choose another one." }, values };
  }
  if (isOrgLimitError(error)) {
    return {
      message: `You have reached the limit of ${MAX_ORGS_PER_USER} organizations per account.`,
      values,
    };
  }
  if (error) {
    return { message: "We could not create the organization. Please try again.", values };
  }

  redirect(`/o/${parsed.data.slug}/setup?step=2`);
}
