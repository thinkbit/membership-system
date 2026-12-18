import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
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

const CARD_CLASS = "rounded-xl border bg-card p-4 sm:p-6";

/** Owners and admins only: a treasurer or member is sent to /forbidden (RLS blocks their writes too). */
export default async function SettingsPage({ params, searchParams }: PageProps<"/o/[slug]/settings">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageOrganization(org.access)) forbidden();

  const [officers, invites] = await Promise.all([getOrgOfficers(org.id), getPendingInvites(org.id)]);
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;

  return (
    <Page width="form">
      <PageHeader
        title="Organization settings"
        description={`Name, branding, membership year, member directory and officers of ${org.name}.`}
      />

      {saved && <Notice tone="success">{saved}</Notice>}

      <PageSection
        id="branding"
        title="Name and branding"
        description={`Your public page lives at /o/${org.slug}. The web address cannot be changed.`}
        className={CARD_CLASS}
      >
        <BrandingForm
          slug={org.slug}
          mode="settings"
          showName
          initial={{ name: org.name, primaryColor: org.primaryColor, logoUrl: await getOrgLogoUrl(org.logoPath) }}
        />
      </PageSection>

      <PageSection
        id="year"
        title="Membership year and grace period"
        description="Applies to renewals and lapsing from now on."
        className={CARD_CLASS}
      >
        <MembershipYearForm
          slug={org.slug}
          mode="settings"
          initial={{ membershipYear: org.settings.membership_year, graceDays: org.settings.grace_days }}
        />
      </PageSection>

      <PageSection
        id="directory"
        title="Member directory"
        description={
          org.settings.directory_enabled ? "On: members can find each other." : "Off (the default): no directory is shown."
        }
        className={CARD_CLASS}
      >
        <DirectorySettingForm slug={org.slug} enabled={org.settings.directory_enabled} />
      </PageSection>

      <PageSection
        id="officers"
        title="Officers"
        description="Invitations are queued in the outbox; no real email is sent. The person becomes an officer when they sign in with the invited address."
        className={CARD_CLASS}
      >
        <div className="space-y-6">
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
        </div>
      </PageSection>
    </Page>
  );
}
