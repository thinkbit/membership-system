import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { MembershipSummary } from "@/components/member-portal/membership-summary";
import { Button } from "@/components/ui/button";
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
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/">
          <ArrowLeft aria-hidden="true" />
          Back to dashboard
        </Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{membership.orgName}</h1>
        <p className="text-sm text-muted-foreground break-words">{membership.fullName}</p>
      </div>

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
              <dt className="text-xs font-medium text-muted-foreground uppercase">Name on record</dt>
              <dd className="text-sm break-words">{membership.fullName}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground uppercase">Member number</dt>
              <dd className="text-sm">{membership.memberNo ?? "Not assigned yet"}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground uppercase">Member since</dt>
              <dd className="text-sm">{formatMemberDate(membership.joinedOn)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
