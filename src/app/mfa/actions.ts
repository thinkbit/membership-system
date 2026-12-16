"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { getOfficerMfaStatus } from "@/lib/auth/mfa";
import { factorIdSchema, qrCodeSrc, totpCodeSchema } from "@/lib/auth/mfa-rules";
import { safeNextPath } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";

export type EnrolmentState =
  | { status: "idle"; message?: string }
  | { status: "scan"; factorId: string; qrCode: string; secret: string; message?: string };

export type CodeFormState = { message?: string };

const FRIENDLY_NAME = "Authenticator app";

const START_FAILED =
  "We could not start the setup. Select 'Set up authenticator app' to try again. If it keeps failing, contact the platform team.";

const enrolSchema = z.object({ factorId: factorIdSchema, code: totpCodeSchema });

function codeErrorMessage(error: { code?: string; status?: number }): string {
  if (error.status === 429 || error.code === "over_request_rate_limit") {
    return "Too many attempts. Wait a minute, then try again.";
  }
  if (error.code === "mfa_challenge_expired") {
    return "That took too long. Enter the code your app shows now.";
  }
  return "That code is wrong or has expired. Enter the 6-digit code your authenticator app shows now.";
}

/**
 * Step 1 of 2FA setup: creates an (unverified) authenticator-app factor and returns its QR code
 * and setup key. Only officers who have no verified factor yet may call it. Earlier unfinished
 * setups are removed first so the user never collects stale, half-enrolled factors.
 */
async function startTotpEnrolment(): Promise<EnrolmentState> {
  const status = await getOfficerMfaStatus();
  if (status.step !== "enrol") {
    return { status: "idle", message: "Two-step verification is already set up for your account. Reload the page to continue." };
  }

  const supabase = await createClient();
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { status: "idle", message: START_FAILED };

  for (const factor of factors.all) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: FRIENDLY_NAME });
  if (error || !data) {
    return {
      status: "idle",
      message:
        error?.code === "mfa_totp_enroll_not_enabled"
          ? "Authenticator apps are not enabled for this site yet. Ask the platform team to turn on TOTP 2FA."
          : START_FAILED,
    };
  }

  return { status: "scan", factorId: data.id, qrCode: qrCodeSrc(data.totp.qr_code), secret: data.totp.secret };
}

/** Step 2 of 2FA setup: the first code from the app verifies the factor and upgrades the session to aal2. */
async function confirmTotpEnrolment(prev: EnrolmentState, formData: FormData): Promise<EnrolmentState> {
  const next = safeNextPath(formData.get("next")?.toString());
  if (prev.status !== "scan") {
    return { status: "idle", message: "The setup was interrupted. Select 'Set up authenticator app' to start again." };
  }

  const parsed = enrolSchema.safeParse({
    factorId: formData.get("factorId")?.toString() ?? "",
    code: formData.get("code")?.toString() ?? "",
  });
  if (!parsed.success) {
    return { ...prev, message: "Enter the 6-digit code from your authenticator app." };
  }

  const status = await getOfficerMfaStatus();
  if (status.step === "done") redirect(next);
  if (status.step !== "enrol") {
    return { status: "idle", message: "Two-step verification is already set up. Reload the page to continue." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: parsed.data.factorId,
    code: parsed.data.code,
  });
  if (error) return { ...prev, message: codeErrorMessage(error) };

  redirect(next);
}

/** The setup screen's single action: `intent=start` shows the QR code, `intent=confirm` checks the first code. */
export async function totpEnrolment(prev: EnrolmentState, formData: FormData): Promise<EnrolmentState> {
  return formData.get("intent") === "confirm" ? confirmTotpEnrolment(prev, formData) : startTotpEnrolment();
}

/** Sign-in 2FA: an enrolled officer enters a code; only a valid one upgrades the session to aal2. */
export async function verifyTotpCode(_prev: CodeFormState, formData: FormData): Promise<CodeFormState> {
  const next = safeNextPath(formData.get("next")?.toString());
  const parsed = totpCodeSchema.safeParse(formData.get("code")?.toString() ?? "");
  if (!parsed.success) return { message: "Enter the 6-digit code from your authenticator app." };

  const status = await getOfficerMfaStatus();
  if (status.step === "done" || status.step === "not_required") redirect(next);
  if (status.step === "enrol" || !status.verifiedFactorId) redirect("/mfa/setup");

  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: status.verifiedFactorId,
    code: parsed.data,
  });
  if (error) return { message: codeErrorMessage(error) };

  redirect(next);
}
