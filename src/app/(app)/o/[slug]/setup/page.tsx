import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";

import { FormActions } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, PageSection } from "@/components/page";
import { canManageOrganization, parseSetupStep } from "@/lib/domain/organization-settings";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getPendingInvites } from "@/lib/org-officers";
import { getOrganizationBySlug } from "@/lib/orgs";
import { BrandingForm } from "../_components/branding-form";
import { InviteForm } from "../_components/invite-form";
import { InvitesList } from "../_components/invites-list";
import { MembershipYearForm } from "../_components/membership-year-form";
import { SetupSteps } from "../_components/setup-steps";

export const metadata: Metadata = { title: "Set up your organization" };

const CARD_CLASS = "rounded-xl border bg-card p-4 sm:p-6";

/**
 * Setup wizard, steps 2 to 4 (step 1, the details, is /o/new): branding, membership year and
 * grace period, then officer invites. Every step can be skipped and revisited in Settings.
 */
export default async function SetupPage({ params, searchParams }: PageProps<"/o/[slug]/setup">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageOrganization(org.access)) forbidden();

  const step = parseSetupStep(query.step);
  const dashboardHref = `/o/${org.slug}/dashboard`;

  return (
    <Page width="form">
      <PageHeader
        title="Set up your organization"
        description="Every step can be skipped and changed later in Settings."
      />

      <SetupSteps current={step} />

      {step === 2 && (
        <PageSection
          id="branding"
          title="Make it yours"
          description="Add your logo and brand colour. They appear in your header and on your public page."
          className={CARD_CLASS}
        >
          <BrandingForm
            slug={org.slug}
            mode="wizard"
            initial={{ name: org.name, primaryColor: org.primaryColor, logoUrl: await getOrgLogoUrl(org.logoPath) }}
            skipHref={`/o/${org.slug}/setup?step=3`}
          />
        </PageSection>
      )}

      {step === 3 && (
        <PageSection
          id="year"
          title="Membership year and grace period"
          description="Decide when memberships renew and how long expired members have before they lapse."
          className={CARD_CLASS}
        >
          <MembershipYearForm
            slug={org.slug}
            mode="wizard"
            initial={{ membershipYear: org.settings.membership_year, graceDays: org.settings.grace_days }}
            skipHref={`/o/${org.slug}/setup?step=4`}
          />
        </PageSection>
      )}

      {step === 4 && <OfficersStep slug={org.slug} orgId={org.id} dashboardHref={dashboardHref} />}
    </Page>
  );
}

async function OfficersStep({ slug, orgId, dashboardHref }: { slug: string; orgId: string; dashboardHref: string }) {
  const invites = await getPendingInvites(orgId);
  return (
    <>
      <PageSection
        id="invite"
        title="Invite your officers"
        description="Invite an admin or a treasurer by email. They join as an officer when they sign in with that address. Invitations are queued in the outbox; no real email is sent."
        className={CARD_CLASS}
      >
        <InviteForm slug={slug} />
      </PageSection>

      <PageSection id="pending-invites" title="Pending invitations">
        <InvitesList invites={invites} />
      </PageSection>

      <FormActions>
        <Button asChild>
          <Link href={dashboardHref}>{invites.length > 0 ? "Finish setup" : "Skip and finish"}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/o/${slug}/setup?step=3`}>Back</Link>
        </Button>
      </FormActions>
    </>
  );
}
