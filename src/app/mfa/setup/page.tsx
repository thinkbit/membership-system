import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader className="text-center">
        <ShieldCheck aria-hidden="true" className="mx-auto mb-2 size-10 text-brand" />
        <CardTitle className="text-xl">
          <h1>Set up two-step verification</h1>
        </CardTitle>
        <CardDescription>
          You are an officer of an organization, so you need an authenticator app (for example Google
          Authenticator, Microsoft Authenticator or 1Password) to open officer pages.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <EnrolmentForm next={next} />
        <MfaSignOut hint="Not your account?" />
      </CardContent>
    </Card>
  );
}
