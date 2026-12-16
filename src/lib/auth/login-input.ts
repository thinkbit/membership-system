import { z } from "zod";

import { CODE_SEPARATORS } from "./code-input";

/**
 * Server-side validation for the email-code sign-in forms (src/app/auth/actions.ts).
 * The company-domain rule is checked separately with isAllowedEmailDomain().
 */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email is too long.")
  .pipe(z.email("Enter a valid email address."));

/** Supabase email OTPs are 6 digits by default (configurable up to 10). Spaces and dashes from a paste are ignored. */
export const otpSchema = z
  .string()
  .transform((value) => value.replace(CODE_SEPARATORS, ""))
  .pipe(z.string().regex(/^\d{6,10}$/, "Enter the 6-digit code from the email (numbers only)."));

export const sendCodeSchema = z.object({ email: emailSchema });
export const verifyCodeSchema = z.object({ email: emailSchema, code: otpSchema });
