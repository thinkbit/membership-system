import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

/**
 * Setup wizard, steps 2 to 4 (step 1, the details, is /o/new): branding, membership year and
 * grace period, then officer invites. Every step can be skipped and revisited in Settings.
 */
export default async function SetupPage({ params, searchParams }: PageProps<"/o/[slug]/setup">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageOrganization(org.access)) redirect("/forbidden");

  const step = parseSetupStep(query.step);
  const dashboardHref = `/o/${org.slug}/dashboard`;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <SetupSteps current={step} />

      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-2xl font-semibold tracking-tight">Make it yours</h1>
            </CardTitle>
            <CardDescription>Add your logo and brand colour. They appear in your header and on your public page.</CardDescription>
          </CardHeader>
          <CardContent>
            <BrandingForm
              slug={org.slug}
              mode="wizard"
              initial={{ name: org.name, primaryColor: org.primaryColor, logoUrl: getOrgLogoUrl(org.logoPath) }}
              skipHref={`/o/${org.slug}/setup?step=3`}
            />
          </CardContent>
        </Card>
      )}

      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-2xl font-semibold tracking-tight">Membership year and grace period</h1>
            </CardTitle>
            <CardDescription>
              Decide when memberships renew and how long expired members have before they lapse.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MembershipYearForm
              slug={org.slug}
              mode="wizard"
              initial={{ membershipYear: org.settings.membership_year, graceDays: org.settings.grace_days }}
              skipHref={`/o/${org.slug}/setup?step=4`}
            />
          </CardContent>
        </Card>
      )}

      {step === 4 && <OfficersStep slug={org.slug} orgId={org.id} dashboardHref={dashboardHref} />}
    </div>
  );
}

async function OfficersStep({ slug, orgId, dashboardHref }: { slug: string; orgId: string; dashboardHref: string }) {
  const invites = await getPendingInvites(orgId);
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">Invite your officers</h1>
          </CardTitle>
          <CardDescription>
            Invite an admin or a treasurer by email. They join as an officer when they sign in with that address. Invitations are
            queued in the outbox; no real email is sent.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <InviteForm slug={slug} />
        </CardContent>
      </Card>

      <section aria-labelledby="pending-invites" className="space-y-3">
        <h2 id="pending-invites" className="text-lg font-semibold">
          Pending invitations
        </h2>
        <InvitesList invites={invites} />
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        <Button asChild variant="ghost">
          <Link href={`/o/${slug}/setup?step=3`}>Back</Link>
        </Button>
        <Button asChild className="sm:ml-auto">
          <Link href={dashboardHref}>{invites.length > 0 ? "Finish setup" : "Skip and finish"}</Link>
        </Button>
      </div>
    </>
  );
}
