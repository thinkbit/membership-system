import { z } from "zod";

import { orgNameSchema } from "./organization";

/**
 * Organization branding, membership year / grace period and officer invites (MEM-01-2).
 * Mirrors the DB constraints (organizations_primary_color_hex, organizations_settings_*,
 * org_invites_*); the DB stays the last line of defense.
 */

// ---------------------------------------------------------------------------------------------
// Who may change an org
// ---------------------------------------------------------------------------------------------

const ORG_MANAGER_ROLES = ["owner", "admin"] as const;

/** Owners and admins edit settings, branding and invite officers. Treasurers and members cannot. */
export function canManageOrganization(access: string | null | undefined): boolean {
  return ORG_MANAGER_ROLES.some((role) => role === access);
}

// ---------------------------------------------------------------------------------------------
// Brand colour
// ---------------------------------------------------------------------------------------------

export const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX_COLOR_PATTERN.test(value);
}

/** WCAG 2 relative luminance of a #RRGGBB colour (0 = black, 1 = white). */
export function relativeLuminance(hex: string): number {
  const channel = (start: number) => {
    const c = parseInt(hex.slice(start, start + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2 contrast ratio between two #RRGGBB colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Normal text needs at least this contrast (WCAG 2 AA). */
export const MIN_TEXT_CONTRAST = 4.5;

/**
 * Text colour for a brand-colour background with at least 4.5:1 contrast (WCAG AA): white when
 * that is enough, else near-black, else pure black. One of white and black always reaches 4.58:1,
 * so every brand colour gets readable text (mid tones such as #3b82f6 used to get white at 3.7:1).
 */
export function readableTextColor(hex: string): string {
  if (!isHexColor(hex)) return "#111111";
  for (const candidate of ["#ffffff", "#111111"]) {
    if (contrastRatio(hex, candidate) >= MIN_TEXT_CONTRAST) return candidate;
  }
  return "#000000";
}

/** Empty input clears the colour (null). Anything else must be #RRGGBB; stored in lowercase. */
const brandColorSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .refine((value) => value === "" || isHexColor(value), "Use a 6-digit hex colour like #1d4ed8.")
      .transform((value) => (value === "" ? null : value.toLowerCase())),
  );

// ---------------------------------------------------------------------------------------------
// Logo upload (bucket org-logos: 2 MB, jpg/png/webp, path <org_id>/<file>)
// ---------------------------------------------------------------------------------------------

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

export const LOGO_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export type LogoMime = keyof typeof LOGO_TYPES;

/** Detects the real image type from the first bytes (a client-supplied file type is not trusted). */
export function sniffImageType(bytes: Uint8Array): LogoMime | null {
  const startsWith = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (startsWith(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

/**
 * True when a stored logo path is a file directly in the org's own folder (<org_id>/<file>), the
 * only place the app writes logos. Mirrors the organizations_logo_path_own_folder constraint.
 */
export function isOwnLogoPath(orgId: string, path: string): boolean {
  const prefix = `${orgId}/`;
  if (!orgId || !path.startsWith(prefix)) return false;
  const file = path.slice(prefix.length);
  return file.length > 0 && !file.includes("/") && file !== "." && file !== "..";
}

/** Returns an error message, or null when the file is acceptable. */
export function validateLogoFile(file: { size: number }, bytes: Uint8Array): string | null {
  if (file.size === 0) return "The file is empty.";
  if (file.size > LOGO_MAX_BYTES) return "The logo must be 2 MB or smaller.";
  if (sniffImageType(bytes) === null) return "Upload a JPG, PNG or WebP image.";
  return null;
}

// ---------------------------------------------------------------------------------------------
// Branding + name form
// ---------------------------------------------------------------------------------------------

export const brandingSchema = z.object({
  /** Present on the settings page, absent in the wizard (the name was set in step 1). */
  name: orgNameSchema.optional(),
  primary_color: brandColorSchema,
});

export type BrandingFieldErrors = Partial<Record<"name" | "primary_color" | "logo", string>>;

export function parseBranding(
  input: unknown,
):
  | { ok: true; data: z.infer<typeof brandingSchema> }
  | { ok: false; errors: BrandingFieldErrors } {
  const parsed = brandingSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: BrandingFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "name" || key === "primary_color") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

// ---------------------------------------------------------------------------------------------
// Membership year and grace period
// ---------------------------------------------------------------------------------------------

export const MEMBERSHIP_YEARS = ["calendar", "anniversary"] as const;
export type MembershipYear = (typeof MEMBERSHIP_YEARS)[number];

export const MEMBERSHIP_YEAR_LABELS: Record<MembershipYear, string> = {
  calendar: "Calendar year",
  anniversary: "Anniversary",
};

export const MEMBERSHIP_YEAR_HINTS: Record<MembershipYear, string> = {
  calendar: "Everyone renews on the same date: January 1 to December 31.",
  anniversary: "Each member renews on the anniversary of the day they joined.",
};

export const GRACE_DAYS_MAX = 365;
export const GRACE_DAYS_DEFAULT = 30;

export const membershipYearSchema = z.object({
  membership_year: z.enum(MEMBERSHIP_YEARS, "Choose calendar year or anniversary."),
  grace_days: z
    .string()
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .regex(/^\d{1,3}$/, `Enter a whole number of days from 0 to ${GRACE_DAYS_MAX}.`)
        .transform(Number)
        .pipe(z.number().max(GRACE_DAYS_MAX, `Grace period can be at most ${GRACE_DAYS_MAX} days.`)),
    ),
});

export type MembershipYearInput = z.infer<typeof membershipYearSchema>;
export type MembershipYearFieldErrors = Partial<Record<"membership_year" | "grace_days", string>>;

export function parseMembershipYear(
  input: unknown,
): { ok: true; data: MembershipYearInput } | { ok: false; errors: MembershipYearFieldErrors } {
  const parsed = membershipYearSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: MembershipYearFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "membership_year" || key === "grace_days") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

// ---------------------------------------------------------------------------------------------
// Officer invites
// ---------------------------------------------------------------------------------------------

/** Roles offered in the invite form. (The DB also lets an owner invite another owner.) */
export const INVITE_ROLES = ["admin", "treasurer"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const INVITE_ROLE_LABELS: Record<InviteRole, string> = {
  admin: "Admin",
  treasurer: "Treasurer",
};

export const INVITE_ROLE_HINTS: Record<InviteRole, string> = {
  admin: "Manages members, levels, settings and finance.",
  treasurer: "Finance only: invoices, payments and receipts.",
};

export const INVITE_EMAIL_MAX_LENGTH = 254;

export const inviteSchema = z.object({
  email: z
    .string()
    .transform((value) => value.trim().toLowerCase())
    .pipe(
      z
        .string()
        .min(1, "Enter the person's email address.")
        .max(INVITE_EMAIL_MAX_LENGTH, "That email address is too long.")
        .pipe(z.email("Enter a valid email address.")),
    ),
  role: z.enum(INVITE_ROLES, "Choose a role."),
});

export type InviteInput = z.infer<typeof inviteSchema>;
export type InviteFieldErrors = Partial<Record<"email" | "role", string>>;

export function parseInvite(
  input: unknown,
): { ok: true; data: InviteInput } | { ok: false; errors: InviteFieldErrors } {
  const parsed = inviteSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: InviteFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "email" || key === "role") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** invite_officer() raises MI001 when the person already holds a role in the org. */
export function isAlreadyOfficerError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "MI001";
}

// ---------------------------------------------------------------------------------------------
// Setup wizard
// ---------------------------------------------------------------------------------------------

export const SETUP_STEPS = [
  { step: 1, title: "Details" },
  { step: 2, title: "Branding" },
  { step: 3, title: "Membership year" },
  { step: 4, title: "Officers" },
] as const;

/** Wizard step from `?step=`. Step 1 happens on /o/new, so the setup page starts at 2. */
export function parseSetupStep(value: string | string[] | undefined): 2 | 3 | 4 {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return n === 3 || n === 4 ? n : 2;
}
