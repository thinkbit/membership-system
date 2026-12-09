import { z } from "zod";

import { formatPhp, parsePhp } from "./money";

/**
 * Membership level rules. Mirrors the DB constraints on membership.membership_levels
 * (supabase/migrations/20261207010000_data_foundation.sql); the DB stays the last line of defense.
 */

export const LEVEL_PERIODS = ["year", "month", "lifetime"] as const;
export type LevelPeriod = (typeof LEVEL_PERIODS)[number];

export const LEVEL_APPROVALS = ["auto", "review"] as const;
export type LevelApproval = (typeof LEVEL_APPROVALS)[number];

export const LEVEL_NAME_MAX_LENGTH = 100;
export const LEVEL_DESCRIPTION_MAX_LENGTH = 500;
/** ₱10,000,000.00. Keeps dues far below the integer column limit (2,147,483,647 centavos). */
export const LEVEL_MAX_DUES_CENTAVOS = 1_000_000_000;

export const LEVEL_PERIOD_LABELS: Record<LevelPeriod, string> = {
  year: "Yearly",
  month: "Monthly",
  lifetime: "Lifetime (one-time)",
};

export const LEVEL_APPROVAL_LABELS: Record<LevelApproval, string> = {
  auto: "Automatic",
  review: "Officer review",
};

/** "₱1,500.50 / year", "₱150.00 / month", "₱5,000.00 one-time", "Free". */
export function formatLevelDues(duesCentavos: number, period: LevelPeriod): string {
  if (duesCentavos === 0) return "Free";
  const amount = formatPhp(duesCentavos);
  return period === "lifetime" ? `${amount} one-time` : `${amount} / ${period}`;
}

/** Value for the dues input when editing: 150050 -> "1,500.50". */
export function duesInputValue(duesCentavos: number): string {
  return formatPhp(duesCentavos).replace("₱", "");
}

/**
 * Dues as typed by an officer ("1,500.50", "₱500", "0") -> integer centavos.
 * Gives a specific message for negatives, too many decimals and non-numbers.
 */
export const duesSchema = z.string().transform((raw, ctx): number => {
  const value = raw.trim();
  const fail = (message: string) => {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  };

  if (value === "") return fail("Enter the dues in pesos (0 for a free level).");
  if (/^-/.test(value) || /^(₱|PHP|Php|php|P)\s*-/.test(value)) return fail("Dues cannot be negative.");
  if (/\.\d{3,}$/.test(value)) return fail("Use at most two decimal places (centavos).");

  const centavos = parsePhp(value);
  if (centavos === null) return fail("Enter a valid amount in pesos, like 1,500.50.");
  if (centavos > LEVEL_MAX_DUES_CENTAVOS) {
    return fail(`Dues must be at most ${formatPhp(LEVEL_MAX_DUES_CENTAVOS)}.`);
  }
  return centavos;
});

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Enter the level name.")
      .max(LEVEL_NAME_MAX_LENGTH, `The name must be at most ${LEVEL_NAME_MAX_LENGTH} characters.`),
  );

const descriptionSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .max(
        LEVEL_DESCRIPTION_MAX_LENGTH,
        `The description must be at most ${LEVEL_DESCRIPTION_MAX_LENGTH} characters.`,
      ),
  )
  .transform((value) => (value === "" ? null : value));

/** HTML checkboxes send "on" when ticked and nothing when unticked. */
const checkboxSchema = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.boolean(), z.null()])
  .optional()
  .transform((value) => value === true || value === "on" || value === "true");

export const levelInputSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional().transform((value) => value ?? null),
  dues: duesSchema,
  period: z.enum(LEVEL_PERIODS, { error: "Choose a billing period: yearly, monthly or lifetime." }),
  approval: z.enum(LEVEL_APPROVALS, { error: "Choose automatic approval or officer review." }),
  active: checkboxSchema,
});

/** Columns written to membership.membership_levels (dues already in centavos). */
export type LevelInput = {
  name: string;
  description: string | null;
  dues_centavos: number;
  period: LevelPeriod;
  approval: LevelApproval;
  active: boolean;
};

export type LevelField = "name" | "description" | "dues" | "period" | "approval" | "active";
export type LevelFieldErrors = Partial<Record<LevelField, string>>;

const LEVEL_FIELDS: readonly string[] = ["name", "description", "dues", "period", "approval", "active"];

/** Validates the level form. Returns the row to write, or one message per invalid field. */
export function parseLevelInput(
  input: unknown,
): { ok: true; data: LevelInput } | { ok: false; errors: LevelFieldErrors } {
  const parsed = levelInputSchema.safeParse(input);
  if (parsed.success) {
    const { dues, ...rest } = parsed.data;
    return { ok: true, data: { ...rest, dues_centavos: dues } };
  }
  const errors: LevelFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && LEVEL_FIELDS.includes(key)) {
      const field = key as LevelField;
      errors[field] ??= issue.message;
    }
  }
  return { ok: false, errors };
}

/** Org roles that may create, edit and delete levels (matches the RLS write policies). */
export const LEVEL_MANAGER_ROLES = ["owner", "admin"] as const;

export function canManageLevels(access: string | null | undefined): boolean {
  return LEVEL_MANAGER_ROLES.some((role) => role === access);
}

/** Postgres unique_violation (membership_levels_org_name_key). */
export function isLevelNameTakenError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

/** Postgres foreign_key_violation: members or applications still use the level. */
export function isLevelInUseError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23503";
}
