import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { MembershipSummary } from "@/components/member-portal/membership-summary";
import { Page, PageHeader } from "@/components/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { formatMemberDate } from "@/lib/domain/member-list";
import { getMyPortalMembership } from "@/lib/member-portal";

export const metadata: Metadata = { title: "Membership" };

/**
 * One of the signed-in member's memberships. Loaded by member id AND the caller's own profile id,
 * so a malformed id, an unknown id and anyone else's membership (even one an officer could read
 * through RLS) all show the same 404.
 */
export default async function MembershipPage({ params }: PageProps<"/memberships/[memberId]">) {
  await requireUser();
  const { memberId } = await params;
  const membership = await getMyPortalMembership(memberId);
  if (!membership) notFound();

  return (
    <Page width="content">
      <PageHeader
        breadcrumbs={[{ label: "Dashboard", href: "/" }, { label: membership.orgName }]}
        title={membership.orgName}
        description={<span className="break-words">{membership.fullName}</span>}
      />

      <MembershipSummary membership={membership} headingLevel="h2" />

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Membership record</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground">Name on record</dt>
              <dd className="text-sm break-words">{membership.fullName}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground">Member number</dt>
              <dd className="text-sm">{membership.memberNo ?? "Not assigned yet"}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground">Member since</dt>
              <dd className="text-sm">{formatMemberDate(membership.joinedOn)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </Page>
  );
}
