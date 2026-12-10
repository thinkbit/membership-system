import { z } from "zod";

import { safeNextPath } from "@/lib/routes";

import { CODE_SEPARATORS } from "./code-input";

/**
 * Officer 2FA rules (MEM-02-2). Pure functions, so the server helpers in ./mfa.ts stay thin
 * and the rules are unit-tested.
 *
 * Who: anyone holding an org officer role (owner, admin, treasurer) in any org.
 * Members without an officer role are never asked to set up 2FA.
 */

export const OFFICER_ROLES = ["owner", "admin", "treasurer"] as const;
export type OfficerRole = (typeof OFFICER_ROLES)[number];

export function isOfficerRole(value: unknown): value is OfficerRole {
  return typeof value === "string" && (OFFICER_ROLES as readonly string[]).includes(value);
}

/** Authenticator assurance level from the Supabase JWT: aal1 = signed in, aal2 = 2FA passed. */
export type Aal = "aal1" | "aal2";

export function normalizeAal(value: unknown): Aal {
  return value === "aal2" ? "aal2" : "aal1";
}

/**
 * What an officer must do before an officer page:
 * - "not_required": not an officer, so never asked.
 * - "enrol": officer without a verified authenticator app: set one up first.
 * - "verify": enrolled officer whose session has not passed 2FA yet: enter a code.
 * - "done": 2FA passed in this session.
 */
export type MfaStep = "not_required" | "enrol" | "verify" | "done";

export function officerMfaStep(input: {
  isOfficer: boolean;
  hasVerifiedFactor: boolean;
  aal: Aal;
}): MfaStep {
  if (!input.isOfficer) return "not_required";
  if (!input.hasVerifiedFactor) return "enrol";
  return input.aal === "aal2" ? "done" : "verify";
}

/** The page that finishes `step`, keeping where the user was going. Null when nothing is needed. */
export function mfaStepPath(step: MfaStep, next: string): string | null {
  const target = safeNextPath(next);
  const query = target === "/" ? "" : `?next=${encodeURIComponent(target)}`;
  if (step === "enrol") return `/mfa/setup${query}`;
  if (step === "verify") return `/mfa/verify${query}`;
  return null;
}

type FactorLike = { factor_type: string; status: string };

/** True when the user has a verified authenticator-app (TOTP) factor. */
export function hasVerifiedTotp(factors: readonly FactorLike[] | null | undefined): boolean {
  return (factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
}

/** Authenticator apps show 6 digits. Spaces (e.g. "123 456") are allowed and removed. */
export const totpCodeSchema = z
  .string()
  .transform((value) => value.replace(CODE_SEPARATORS, ""))
  .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."));

/** Supabase factor ids are uuids. */
export const factorIdSchema = z.uuid();

/** Turns the enrol response's QR code (SVG markup or a data URL) into an <img src>. */
export function qrCodeSrc(qrCode: string): string {
  if (qrCode.startsWith("data:")) return qrCode;
  return `data:image/svg+xml;utf-8,${encodeURIComponent(qrCode)}`;
}
