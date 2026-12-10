import { notFound } from "next/navigation";
import { BadgeCheck, CircleAlert } from "lucide-react";

import { OrgBanner } from "@/components/org-banner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatManilaDate } from "@/lib/dates";
import { VERIFY_STANDING_LABELS } from "@/lib/domain/membership-card";
import { verifyMember } from "@/lib/membership-card";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getPublicOrganization } from "@/lib/public-org";

/**
 * Public member verification (no sign-in), opened by the QR code on the membership card.
 * Shows ONLY the member's name, level and Active or Lapsed, read through
 * membership.verify_member(): never email, phone, expiry dates or payment data.
 * An unknown org or member number shows "No member found" (not-found.tsx).
 */
export default async function VerifyMemberPage({ params }: PageProps<"/o/[slug]/verify/[memberNo]">) {
  const { slug, memberNo } = await params;
  const org = await getPublicOrganization(slug);
  if (!org) notFound();
  const member = await verifyMember(org.slug, memberNo);
  if (!member) notFound();

  const active = member.standing === "active";
  const Icon = active ? BadgeCheck : CircleAlert;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <OrgBanner name={org.name} logoUrl={getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />

      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="flex items-center gap-2 text-lg">
              <Icon aria-hidden="true" className={active ? "size-5 text-primary" : "size-5 text-destructive"} />
              Membership verification
            </h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="space-y-4">
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground uppercase">Name</dt>
              <dd className="text-xl font-semibold break-words" data-testid="verify-name">
                {member.name}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground uppercase">Level</dt>
              <dd className="break-words" data-testid="verify-level">
                {member.levelName}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-muted-foreground uppercase">Status</dt>
              <dd data-testid="verify-status">
                <Badge variant={active ? "default" : "destructive"} className="text-sm">
                  {VERIFY_STANDING_LABELS[member.standing]}
                </Badge>
              </dd>
            </div>
          </dl>
          <p className="mt-6 text-xs text-muted-foreground">
            Checked {formatManilaDate(new Date())} (Philippine time) against the records of {org.name}.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
