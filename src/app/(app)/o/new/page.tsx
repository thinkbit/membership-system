import type { Metadata } from "next";

import { Page, PageHeader } from "@/components/page";
import { Card, CardContent } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { SetupSteps } from "../[slug]/_components/setup-steps";
import { NewOrganizationForm } from "./new-organization-form";

export const metadata: Metadata = { title: "Create an organization" };

export default async function NewOrganizationPage() {
  await requireUser();
  return (
    <Page width="narrow">
      <SetupSteps current={1} />
      <PageHeader
        title="Create your organization"
        description="Set up a space for your club or alumni group. You become its owner. Next you add branding, your membership year and your officers."
      />
      <Card>
        <CardContent>
          <NewOrganizationForm />
        </CardContent>
      </Card>
    </Page>
  );
}
