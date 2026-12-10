import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getOrgOfficers, getPendingInvites } from "@/lib/org-officers";
import { accessLabel, getOrganizationBySlug } from "@/lib/orgs";
import { BrandingForm } from "../_components/branding-form";
import { InviteForm } from "../_components/invite-form";
import { InvitesList } from "../_components/invites-list";
import { MembershipYearForm } from "../_components/membership-year-form";
import { DirectorySettingForm } from "./directory-setting-form";

export const metadata: Metadata = { title: "Organization settings" };

const SAVED_MESSAGES: Record<string, string> = {
  branding: "Name and branding saved.",
  year: "Membership year and grace period saved.",
  directory: "Member directory setting saved.",
};

/** Owners and admins only: a treasurer or member is sent to /forbidden (RLS blocks their writes too). */
export default async function SettingsPage({ params, searchParams }: PageProps<"/o/[slug]/settings">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageOrganization(org.access)) forbidden();

  const [officers, invites] = await Promise.all([getOrgOfficers(org.id), getPendingInvites(org.id)]);
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Organization settings</h1>
        <p className="text-sm text-muted-foreground">Name, branding, membership year, member directory and officers of {org.name}.</p>
      </div>

      {saved && (
        <p role="status" className="rounded-md border bg-accent px-3 py-2 text-sm text-accent-foreground">
          {saved}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-semibold">Name and branding</h2>
          </CardTitle>
          <CardDescription>Your public page lives at /o/{org.slug}. The URL name cannot be changed.</CardDescription>
        </CardHeader>
        <CardContent>
          <BrandingForm
            slug={org.slug}
            mode="settings"
            showName
            initial={{ name: org.name, primaryColor: org.primaryColor, logoUrl: getOrgLogoUrl(org.logoPath) }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-semibold">Membership year and grace period</h2>
          </CardTitle>
          <CardDescription>Applies to renewals and lapsing from now on.</CardDescription>
        </CardHeader>
        <CardContent>
          <MembershipYearForm
            slug={org.slug}
            mode="settings"
            initial={{ membershipYear: org.settings.membership_year, graceDays: org.settings.grace_days }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-semibold">Member directory</h2>
          </CardTitle>
          <CardDescription>
            {org.settings.directory_enabled ? "On: members can find each other." : "Off (the default): no directory is shown."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DirectorySettingForm slug={org.slug} enabled={org.settings.directory_enabled} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="text-lg font-semibold">Officers</h2>
          </CardTitle>
          <CardDescription>
            Invitations are queued in the outbox; no real email is sent. The person becomes an officer when they sign in with the invited
            address.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <ul className="divide-y rounded-xl border bg-card" aria-label="Current officers">
            {officers.map((officer) => (
              <li key={officer.profileId} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{officer.name}</span>
                  {officer.email && officer.email !== officer.name && (
                    <span className="block truncate text-xs text-muted-foreground">{officer.email}</span>
                  )}
                </span>
                <Badge variant="secondary">{accessLabel(officer.role)}</Badge>
              </li>
            ))}
          </ul>

          <section aria-labelledby="invite-heading" className="space-y-3">
            <h3 id="invite-heading" className="font-medium">
              Invite an officer
            </h3>
            <InviteForm slug={org.slug} />
          </section>

          <section aria-labelledby="pending-heading" className="space-y-3">
            <h3 id="pending-heading" className="font-medium">
              Pending invitations
            </h3>
            <InvitesList invites={invites} />
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
