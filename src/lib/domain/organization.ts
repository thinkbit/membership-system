import { z } from "zod";

/**
 * Organization name and slug rules. Mirrors the DB constraints in
 * supabase/migrations/20261207010000_data_foundation.sql (organizations_slug_format,
 * organizations_name_length); the DB stays the last line of defense.
 */

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 63;
export const ORG_NAME_MAX_LENGTH = 200;

/** Per-user cap enforced by membership.create_organization() (MEM-B01). Keep in sync with the SQL. */
export const MAX_ORGS_PER_USER = 5;

/** Slugs that would collide with app routes or look official. Compared in lowercase. */
export const RESERVED_SLUGS: readonly string[] = [
  "new",
  "admin",
  "api",
  "app",
  "auth",
  "login",
  "logout",
  "forbidden",
  "apply",
  "verify",
  "directory",
  "settings",
  "support",
  "www",
];

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .min(SLUG_MIN_LENGTH, `The web address must be at least ${SLUG_MIN_LENGTH} characters.`)
  .max(SLUG_MAX_LENGTH, `The web address must be at most ${SLUG_MAX_LENGTH} characters.`)
  .refine((value) => !/\s/.test(value), "The web address cannot contain spaces. Use hyphens instead.")
  .refine((value) => value === value.toLowerCase(), "Use lowercase letters only in the web address.")
  .refine(
    (value) => SLUG_PATTERN.test(value),
    "Use only lowercase letters, numbers and single hyphens, with no hyphen at the start or end.",
  )
  .refine((value) => !RESERVED_SLUGS.includes(value), "This web address is reserved. Choose another one.");

export const orgNameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Enter the organization name.")
      .max(ORG_NAME_MAX_LENGTH, `The name must be at most ${ORG_NAME_MAX_LENGTH} characters.`),
  );

export const createOrganizationSchema = z.object({ name: orgNameSchema, slug: slugSchema });
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export type OrganizationFieldErrors = Partial<Record<"name" | "slug", string>>;

/** Suggests a slug from a name: "Ateneo Alumni 2005!" -> "ateneo-alumni-2005". Result may still be invalid (too short). */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, "");
}

/** Validates the create-organization form. Returns data, or one message per invalid field. */
export function parseCreateOrganization(
  input: unknown,
):
  | { ok: true; data: CreateOrganizationInput }
  | { ok: false; errors: OrganizationFieldErrors } {
  const parsed = createOrganizationSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: OrganizationFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "name" || key === "slug") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** Postgres unique_violation (organizations_slug_key). */
export function isSlugTakenError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

/** Postgres program_limit_exceeded, raised by create_organization() past MAX_ORGS_PER_USER. */
export function isOrgLimitError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "54000";
}
