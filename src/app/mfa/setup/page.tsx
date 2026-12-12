import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { AuthCard } from "@/components/auth/auth-card";
import { getOfficerMfaStatus } from "@/lib/auth/mfa";
import { mfaStepPath } from "@/lib/auth/mfa-rules";
import { safeNextPath } from "@/lib/routes";
import { MfaSignOut } from "../sign-out-link";
import { EnrolmentForm } from "./enrolment-form";

export const metadata: Metadata = { title: "Set up two-step verification" };

/** Officers without an authenticator app land here before any officer page. Members never do. */
export default async function MfaSetupPage({ searchParams }: PageProps<"/mfa/setup">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const status = await getOfficerMfaStatus();

  if (status.step === "not_required" || status.step === "done") redirect(next);
  if (status.step === "verify") redirect(mfaStepPath("verify", next) ?? "/mfa/verify");

  return (
    <AuthCard
      icon={<ShieldCheck className="size-10 text-brand" />}
      title="Set up two-step verification"
      description="You are an officer of an organization, so officer pages need a code from an authenticator app (for example Google Authenticator, Microsoft Authenticator or 1Password) as well as your sign-in."
    >
      <EnrolmentForm next={next} />
      <MfaSignOut />
    </AuthCard>
  );
}
