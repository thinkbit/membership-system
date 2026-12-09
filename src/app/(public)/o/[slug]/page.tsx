import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { UserPlus } from "lucide-react";

import { OrgBanner } from "@/components/org-banner";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth/session";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getMyOrganizations } from "@/lib/orgs";
import { getPublicOrganization } from "@/lib/public-org";

export async function generateMetadata({ params }: PageProps<"/o/[slug]">): Promise<Metadata> {
  const org = await getPublicOrganization((await params).slug);
  return { title: org ? org.name : "Organization" };
}

/**
 * Public org landing page (no sign-in). Shows the org name, logo and a join link, and nothing else:
 * no members, officers, finance or settings. Signed-in members and officers of the org see an
 * "Open dashboard" button instead of the sign-in link, so owners can preview their own page.
 */
export default async function OrgLandingPage({ params }: PageProps<"/o/[slug]">) {
  const { slug } = await params;
  const org = await getPublicOrganization(slug);
  if (!org) notFound();

  const user = await getCurrentUser();
  const isPartOfOrg = user ? (await getMyOrganizations()).some((o) => o.slug === org.slug) : false;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <OrgBanner
        as="h1"
        name={org.name}
        logoUrl={getOrgLogoUrl(org.logoPath)}
        color={org.primaryColor}
        className="px-5 py-6 sm:px-8 sm:py-10"
      />

      <section aria-labelledby="join-heading" className="space-y-4">
        <h2 id="join-heading" className="text-xl font-semibold tracking-tight">
          Become a member of {org.name}
        </h2>
        <p className="text-muted-foreground">
          Choose a membership level and apply online. You can pay and renew from your phone once you are in.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button asChild size="lg">
            <Link href={`/apply/${org.slug}`}>
              <UserPlus aria-hidden="true" />
              Join {org.name}
            </Link>
          </Button>
          <Button asChild variant="ghost" size="lg">
            {isPartOfOrg ? (
              <Link href={`/o/${org.slug}/dashboard`}>Open dashboard</Link>
            ) : (
              <Link href={`/login?next=${encodeURIComponent(`/o/${org.slug}/dashboard`)}`}>Already a member? Sign in</Link>
            )}
          </Button>
        </div>
      </section>
    </div>
  );
}
