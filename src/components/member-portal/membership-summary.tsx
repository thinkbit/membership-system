import Link from "next/link";
import { BookUser, CalendarClock, ChevronRight, IdCard, Receipt, UserRound } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { linkClass } from "@/components/text-link";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMemberDate } from "@/lib/domain/member-list";
import type { ExpiryTone } from "@/lib/domain/member-portal";
import { cardAvailability } from "@/lib/domain/membership-card";
import { isInGoodStanding, type MemberStatus } from "@/lib/domain/member-status";
import { memberStatusExplanation } from "@/lib/domain/member-status-explanation";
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

/** 44 px tall touch targets on phones, the usual size from sm up. */
const ACTION_CLASS = "h-11 sm:h-9";

/** One membership on the member dashboard: status, level, expiry, open dues and quick actions. */
export function MembershipSummary({ membership: m, linkTitle = false, headingLevel: Heading = "h3" }: Props) {
  const { summary } = m;
  const membershipHref = `/memberships/${m.memberId}`;
  const titleId = `membership-${m.memberId}-title`;
  const hasDues = summary.openDues.count > 0;
  const hasCard = cardAvailability(summary.status, m.memberNo).kind === "card";
  // MEM-08-5: only when the org has turned its directory on; it is for members in good standing.
  const hasDirectory = m.directoryEnabled && isInGoodStanding(summary.status);
  const statusExplanation = memberStatusExplanation(summary.status, "member");

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Heading id={titleId} className="text-base">
            {linkTitle ? (
              <Link href={membershipHref} className={linkClass("primary", "text-foreground")}>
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
            <dt className="text-xs font-medium text-muted-foreground">Status</dt>
            <dd>
              <Badge variant={STATUS_VARIANTS[summary.status]}>{summary.statusLabel}</Badge>
              {/* MEM-07-4: Grace and Lapsed come with a plain sentence, never colour alone. */}
              {statusExplanation && (
                <span className="mt-1 block text-xs break-words text-muted-foreground">{statusExplanation}</span>
              )}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground">Level</dt>
            <dd className="text-sm">{summary.levelName}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs font-medium text-muted-foreground">Valid until</dt>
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
            <dt className="text-xs font-medium text-muted-foreground">Open dues</dt>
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
        {/* aria-describedby adds the org name (the card heading), so screen readers can tell the
            links of several memberships apart. */}
        <Button asChild variant={hasDues ? "default" : "outline"} className={ACTION_CLASS}>
          <Link href={`${membershipHref}/invoices`} aria-describedby={titleId}>
            <Receipt aria-hidden="true" />
            View open invoices
          </Link>
        </Button>
        {hasCard && (
          <Button asChild variant="outline" className={ACTION_CLASS}>
            <Link href={`/card#card-${m.memberId}`} aria-describedby={titleId}>
              <IdCard aria-hidden="true" />
              Membership card
            </Link>
          </Button>
        )}
        {hasDirectory && (
          <Button asChild variant="outline" className={ACTION_CLASS}>
            <Link href={`${membershipHref}/directory`} aria-describedby={titleId}>
              <BookUser aria-hidden="true" />
              Member directory
            </Link>
          </Button>
        )}
        <Button asChild variant="outline" className={ACTION_CLASS}>
          <Link href="/profile">
            <UserRound aria-hidden="true" />
            Edit profile
          </Link>
        </Button>
        {linkTitle && (
          <Button asChild variant="ghost" className={cn(ACTION_CLASS, "sm:ml-auto")}>
            <Link href={membershipHref} aria-describedby={titleId}>
              Membership details
              <ChevronRight aria-hidden="true" />
            </Link>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
