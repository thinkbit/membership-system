import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { AuthCard } from "@/components/auth/auth-card";
import { getOfficerMfaStatus } from "@/lib/auth/mfa";
import { mfaStepPath } from "@/lib/auth/mfa-rules";
import { safeNextPath } from "@/lib/routes";
import { MfaSignOut } from "../sign-out-link";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Enter your authenticator code" };

/** Enrolled officers enter a code here after each sign-in before any officer page. */
export default async function MfaVerifyPage({ searchParams }: PageProps<"/mfa/verify">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const status = await getOfficerMfaStatus();

  if (status.step === "not_required" || status.step === "done") redirect(next);
  if (status.step === "enrol") redirect(mfaStepPath("enrol", next) ?? "/mfa/setup");

  return (
    <AuthCard
      icon={<ShieldCheck className="size-10 text-brand" />}
      title="Enter your authenticator code"
      description="Officer pages need two-step verification. Enter the code from your authenticator app to continue."
    >
      <VerifyForm next={next} />
      <div className="space-y-2">
        <p className="text-center text-sm text-muted-foreground">
          Lost your authenticator app? Ask the platform team to reset your two-step verification.
        </p>
        <MfaSignOut />
      </div>
    </AuthCard>
  );
}
