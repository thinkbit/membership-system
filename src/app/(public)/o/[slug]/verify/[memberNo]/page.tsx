import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { BadgeCheck, CircleAlert, Hourglass, ShieldCheck } from "lucide-react";

import { OrgBanner } from "@/components/org-banner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatManilaDate } from "@/lib/dates";
import { VERIFY_STANDING_DESCRIPTIONS, VERIFY_STANDING_LABELS, type VerifiedMember } from "@/lib/domain/membership-card";
import { verifyMember, VerifyRateLimitError } from "@/lib/membership-card";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getPublicOrganization } from "@/lib/public-org";
import { clientIp, verifyClientKey, VERIFY_WINDOW_MINUTES } from "@/lib/verify-rate-limit";

/** "limited" when this visitor made too many lookups recently (per-IP limit, MEM-08-3). */
async function lookUp(slug: string, memberNo: string): Promise<VerifiedMember | null | "limited"> {
  const key = verifyClientKey(clientIp(await headers()));
  try {
    return await verifyMember(slug, memberNo, key);
  } catch (error) {
    if (error instanceof VerifyRateLimitError) return "limited";
    throw error;
  }
}

/**
 * Public member verification (no sign-in), opened by the QR code on the membership card.
 * Shows ONLY the member's name, level and Active or Lapsed, read through
 * membership.verify_member(): never email, phone, expiry dates or payment data.
 * An unknown org or member number shows "No member found" (not-found.tsx). Lookups are limited
 * per visitor IP, so member numbers cannot be checked in bulk (MEM-08-3).
 */
export default async function VerifyMemberPage({ params }: PageProps<"/o/[slug]/verify/[memberNo]">) {
  const { slug, memberNo } = await params;
  const org = await getPublicOrganization(slug);
  if (!org) notFound();
  const member = await lookUp(org.slug, memberNo);
  if (!member) notFound();

  if (member === "limited") {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <OrgBanner name={org.name} logoUrl={getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="flex items-center gap-2 text-lg">
                <Hourglass aria-hidden="true" className="size-5 text-muted-foreground" />
                Too many checks
              </h1>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p role="status" className="text-sm text-muted-foreground">
              Too many membership checks came from your network. Wait {VERIFY_WINDOW_MINUTES} minutes, then scan the card
              again.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const active = member.standing === "active";
  const Icon = active ? BadgeCheck : CircleAlert;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <OrgBanner name={org.name} logoUrl={getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />

      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="flex items-center gap-2 text-lg">
              <ShieldCheck aria-hidden="true" className="size-5 text-muted-foreground" />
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
              {/* Status is text with an icon (check or warning), never colour alone. */}
              <dd data-testid="verify-status">
                <Badge variant={active ? "default" : "destructive"} className="gap-1.5 px-2.5 py-1 text-sm [&>svg]:size-4">
                  <Icon aria-hidden="true" />
                  {VERIFY_STANDING_LABELS[member.standing]}
                </Badge>
              </dd>
              <dd className="text-sm text-muted-foreground" data-testid="verify-status-description">
                {VERIFY_STANDING_DESCRIPTIONS[member.standing]}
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
