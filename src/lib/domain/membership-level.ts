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
/** Upper bound for a level's maximum number of members (the DB only requires > 0). */
export const LEVEL_MAX_MEMBERS_LIMIT = 100_000;

/**
 * Member statuses that take a seat on a level and count against `max_members`.
 * Mirror of membership.is_level_seat_status() (migration 20261209000000); keep both in sync.
 */
export const LEVEL_SEAT_STATUSES = ["pending_payment", "active", "grace", "suspended"] as const;

/** Plain-word billing periods, shown on the level form, the level list and the admin overview. */
export const LEVEL_PERIOD_LABELS: Record<LevelPeriod, string> = {
  year: "Every year",
  month: "Every month",
  lifetime: "Once (lifetime)",
};

/** Plain-word approval rules (the join form says the same: "An officer reviews each application."). */
export const LEVEL_APPROVAL_LABELS: Record<LevelApproval, string> = {
  auto: "Applicants join right away",
  review: "An officer reviews each application",
};

/** "₱1,500.50 / year", "₱150.00 / month", "₱5,000.00 one-time", "₱0.00 (free)". Always 2 decimals. */
export function formatLevelDues(duesCentavos: number, period: LevelPeriod): string {
  if (duesCentavos === 0) return `${formatPhp(0)} (free)`;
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

/**
 * Maximum number of members, as typed ("", "25", "1,000"). Empty means no limit (null).
 * Whole numbers from 1 to LEVEL_MAX_MEMBERS_LIMIT.
 */
export const maxMembersSchema = z
  .string()
  .optional()
  .transform((raw, ctx): number | null => {
    const typed = (raw ?? "").trim();
    if (typed === "") return null;
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    };
    // Commas only as thousands separators ("1,000"), so "1,0,0" is not silently read as 100.
    if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(typed)) {
      return fail("Enter a whole number, or leave it empty for no limit.");
    }
    const value = typed.replace(/,/g, "");
    const count = Number(value);
    if (!Number.isInteger(count)) return fail("Enter a whole number of members.");
    if (count < 1) return fail("The maximum must be at least 1. Leave it empty for no limit.");
    if (count > LEVEL_MAX_MEMBERS_LIMIT) {
      return fail(`The maximum must be at most ${LEVEL_MAX_MEMBERS_LIMIT.toLocaleString("en-PH")}.`);
    }
    return count;
  });

export const levelInputSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional().transform((value) => value ?? null),
  dues: duesSchema,
  period: z.enum(LEVEL_PERIODS, { error: "Choose how often members pay: every year, every month or once." }),
  approval: z.enum(LEVEL_APPROVALS, { error: "Choose whether applicants join right away or an officer reviews each application." }),
  maxMembers: maxMembersSchema,
});

/** Columns written to membership.membership_levels (dues already in centavos). */
export type LevelInput = {
  name: string;
  description: string | null;
  dues_centavos: number;
  period: LevelPeriod;
  approval: LevelApproval;
  max_members: number | null;
};

export type LevelField = "name" | "description" | "dues" | "period" | "approval" | "maxMembers";
export type LevelFieldErrors = Partial<Record<LevelField, string>>;

const LEVEL_FIELDS: readonly string[] = ["name", "description", "dues", "period", "approval", "maxMembers"];

/** Validates the level form. Returns the row to write, or one message per invalid field. */
export function parseLevelInput(
  input: unknown,
): { ok: true; data: LevelInput } | { ok: false; errors: LevelFieldErrors } {
  const parsed = levelInputSchema.safeParse(input);
  if (parsed.success) {
    const { dues, maxMembers, ...rest } = parsed.data;
    return { ok: true, data: { ...rest, dues_centavos: dues, max_members: maxMembers } };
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

/** Key used to compare level names the way the DB unique index does (lower(btrim(name))). */
export function levelNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * The existing level (archived ones included) that already uses `name` in this org, ignoring
 * case and extra spaces, or null. `exceptId` skips the level being edited.
 */
export function findLevelWithName<T extends { id: string; name: string }>(
  levels: readonly T[],
  name: string,
  exceptId: string | null = null,
): T | null {
  const key = levelNameKey(name);
  return levels.find((level) => level.id !== exceptId && levelNameKey(level.name) === key) ?? null;
}

export function levelNameTakenMessage(existing: { name: string; active: boolean }): string {
  return existing.active
    ? `A level named "${existing.name}" already exists in this organization.`
    : `An archived level is named "${existing.name}". Restore it or choose another name.`;
}

/** "Up to 2 members", "Up to 1 member", "No limit". */
export function formatMaxMembers(maxMembers: number | null): string {
  if (maxMembers === null) return "No limit";
  return `Up to ${maxMembers.toLocaleString("en-PH")} member${maxMembers === 1 ? "" : "s"}`;
}

/** Shown when an approval would go over the level's maximum (same wording as the DB trigger). */
export function levelFullMessage(levelName: string, maxMembers: number): string {
  return `The level "${levelName}" is full: it allows at most ${maxMembers} member${maxMembers === 1 ? "" : "s"}.`;
}

/** Field message when an officer lowers the maximum below the members who already hold a seat. */
export function maxBelowSeatsMessage(seatsTaken: number): string {
  return `${seatsTaken} member${seatsTaken === 1 ? " already holds" : "s already hold"} this level. Enter at least ${seatsTaken}, or leave it empty for no limit.`;
}

/** True when the level has a maximum and every seat is taken. */
export function isLevelFull(maxMembers: number | null, seatsTaken: number): boolean {
  return maxMembers !== null && seatsTaken >= maxMembers;
}

/**
 * New order after moving `id` one place up or down. Returns null when it cannot move (already
 * first/last, or unknown id), so callers can skip the write.
 */
export function moveLevelId(ids: readonly string[], id: string, direction: "up" | "down"): string[] | null {
  const from = ids.indexOf(id);
  if (from === -1) return null;
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Org roles that may create, edit, archive and reorder levels (matches the RLS write policies). */
export const LEVEL_MANAGER_ROLES = ["owner", "admin"] as const;

export function canManageLevels(access: string | null | undefined): boolean {
  return LEVEL_MANAGER_ROLES.some((role) => role === access);
}

/** Postgres unique_violation (membership_levels_org_name_key). */
export function isLevelNameTakenError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

/** Raised by the members_check_level_capacity trigger when an approval would exceed max_members. */
export function isLevelFullError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "ML001";
}

/** Raised by the members_check_level_capacity trigger when a member is put on an archived level. */
export function isLevelArchivedError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "ML002";
}
