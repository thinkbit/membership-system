import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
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
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href={`/memberships/${membership.memberId}/directory`}>
          <ArrowLeft aria-hidden="true" />
          Back to directory
        </Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Directory settings</h1>
        <p className="text-sm text-muted-foreground break-words">{membership.orgName}</p>
      </div>

      {!membership.directoryEnabled && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm">
          {membership.orgName} has not turned on its member directory yet. Your choices are saved and used once it is
          on.
        </p>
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
    </div>
  );
}
