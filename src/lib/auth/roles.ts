/**
 * Roles are stored in membership.user_roles (one row per user).
 * Users without a row get DEFAULT_ROLE. Admin rows are inserted by an admin (see README).
 */

export const ROLES = ["admin", "member"] as const;
export type Role = (typeof ROLES)[number];

export const DEFAULT_ROLE: Role = "member";

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** Maps a raw DB value (or null when no row exists) to a valid role. */
export function normalizeRole(value: unknown): Role {
  return isRole(value) ? value : DEFAULT_ROLE;
}

/** True when `role` satisfies `required`. Admins satisfy every requirement. */
export function hasRole(role: Role | null | undefined, required: Role | readonly Role[]): boolean {
  if (!role) return false;
  if (role === "admin") return true;
  const list: readonly Role[] = typeof required === "string" ? [required] : required;
  return list.includes(role);
}

export function roleLabel(role: Role): string {
  return role === "admin" ? "Admin" : "Member";
}
