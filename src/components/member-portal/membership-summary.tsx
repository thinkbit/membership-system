import Link from "next/link";
import { CalendarClock, ChevronRight, IdCard, Receipt, UserRound } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMemberDate } from "@/lib/domain/member-list";
import type { ExpiryTone } from "@/lib/domain/member-portal";
import { cardAvailability } from "@/lib/domain/membership-card";
import type { MemberStatus } from "@/lib/domain/member-status";
import type { PortalMembership } from "@/lib/member-portal";
import { cn } from "@/lib/utils";

const STATUS_VARIANTS: Record<MemberStatus, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  grace: "secondary",
  pending_payment: "secondary",
  applied: "outline",
  lapsed: "destructive",
  suspended: "destructive",
  rejected: "outline",
  archived: "outline",
};

const EXPIRY_TONE_CLASS: Record<ExpiryTone, string> = {
  none: "text-muted-foreground",
  ok: "text-muted-foreground",
  soon: "font-medium text-foreground",
  expired: "font-medium text-destructive",
};

type Props = {
  membership: PortalMembership;
  /** On the dashboard the title links to the membership page. */
  linkTitle?: boolean;
  headingLevel?: "h2" | "h3";
};

/** One membership on the member dashboard: status, level, expiry, open dues and quick actions. */
export function MembershipSummary({ membership: m, linkTitle = false, headingLevel: Heading = "h3" }: Props) {
  const { summary } = m;
  const membershipHref = `/memberships/${m.memberId}`;
  const titleId = `membership-${m.memberId}-title`;
  const hasDues = summary.openDues.count > 0;
  const hasCard = cardAvailability(summary.status, m.memberNo).kind === "card";

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Heading id={titleId} className="text-base">
            {linkTitle ? (
              <Link
                href={membershipHref}
                className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {m.orgName}
              </Link>
            ) : (
              m.orgName
            )}
          </Heading>
        </CardTitle>
        <CardDescription>{m.memberNo ? `Member no. ${m.memberNo}` : "Member number not assigned yet"}</CardDescription>
      </CardHeader>

      <CardContent>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground uppercase">Status</dt>
            <dd>
              <Badge variant={STATUS_VARIANTS[summary.status]}>{summary.statusLabel}</Badge>
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground uppercase">Level</dt>
            <dd className="text-sm">{summary.levelName}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground uppercase">Valid until</dt>
            <dd className="text-sm">
              {summary.expiresOn ? formatMemberDate(summary.expiresOn) : "No end date"}
              {summary.expiresOn && (
                <span className={cn("mt-0.5 flex items-center gap-1 text-xs", EXPIRY_TONE_CLASS[summary.expiryTone])}>
                  <CalendarClock aria-hidden="true" className="size-3.5" />
                  {summary.expiryText}
                </span>
              )}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground uppercase">Open dues</dt>
            <dd>
              <span className={cn("text-lg font-semibold tabular-nums", hasDues && "text-foreground")}>
                {summary.openDues.formatted}
              </span>
              <span className="block text-xs text-muted-foreground">
                {summary.openDues.count === 0
                  ? "Nothing to pay"
                  : summary.openDues.count === 1
                    ? "1 open invoice"
                    : `${summary.openDues.count} open invoices`}
              </span>
            </dd>
          </div>
        </dl>
      </CardContent>

      <CardFooter className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button asChild variant={hasDues ? "default" : "outline"}>
          <Link href={`${membershipHref}/invoices`}>
            <Receipt aria-hidden="true" />
            View open invoices
          </Link>
        </Button>
        {hasCard && (
          <Button asChild variant="outline">
            <Link href={`/card#card-${m.memberId}`}>
              <IdCard aria-hidden="true" />
              Membership card
            </Link>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href="/profile">
            <UserRound aria-hidden="true" />
            Edit profile
          </Link>
        </Button>
        {linkTitle && (
          <Button asChild variant="ghost" className="sm:ml-auto">
            <Link href={membershipHref}>
              Membership details
              <ChevronRight aria-hidden="true" />
            </Link>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
