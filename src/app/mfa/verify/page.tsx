import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader className="text-center">
        <ShieldCheck aria-hidden="true" className="mx-auto mb-2 size-10 text-brand" />
        <CardTitle className="text-xl">
          <h1>Enter your authenticator code</h1>
        </CardTitle>
        <CardDescription>
          Open your authenticator app and enter the 6-digit code for this site to continue to officer pages.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <VerifyForm next={next} />
        <MfaSignOut hint="Lost your authenticator app? Ask the platform team to reset it, or" />
      </CardContent>
    </Card>
  );
}
