import type { Metadata } from "next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { SetupSteps } from "../[slug]/_components/setup-steps";
import { NewOrganizationForm } from "./new-organization-form";

export const metadata: Metadata = { title: "Create an organization" };

export default async function NewOrganizationPage() {
  await requireUser();
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <SetupSteps current={1} />
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">Create your organization</h1>
          </CardTitle>
          <CardDescription>
            Set up a space for your club or alumni group. You become its owner. Next you add branding, your membership year and your officers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <NewOrganizationForm />
        </CardContent>
      </Card>
    </div>
  );
}
