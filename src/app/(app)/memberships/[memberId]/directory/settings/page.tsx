import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getMyDirectorySettings } from "@/lib/member-directory";

import { DirectorySettingsForm } from "./directory-settings-form";

export const metadata: Metadata = { title: "Directory settings" };

/** The member's own directory opt-in and field choices for one membership (MEM-08-5). */
export default async function DirectorySettingsPage({ params }: PageProps<"/memberships/[memberId]/directory/settings">) {
  await requireUser();
  const { memberId } = await params;
  const settings = await getMyDirectorySettings(memberId);
  if (!settings) notFound();
  const { membership } = settings;

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: membership.orgName, href: `/memberships/${membership.memberId}` },
          { label: "Member directory", href: `/memberships/${membership.memberId}/directory` },
          { label: "Directory settings" },
        ]}
        title="Directory settings"
        description={<span className="break-words">{membership.orgName}</span>}
      />

      {!membership.directoryEnabled && (
        <Notice tone="info" role="none">
          {membership.orgName} has not turned on its member directory yet. Your choices are saved and used once it is
          on.
        </Notice>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Your listing</h2>
          </CardTitle>
          <CardDescription>You decide whether you are listed and what others see.</CardDescription>
        </CardHeader>
        <CardContent>
          <DirectorySettingsForm
            memberId={membership.memberId}
            orgName={membership.orgName}
            options={settings.options}
            initial={{ optIn: settings.optIn, fields: settings.fields }}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
