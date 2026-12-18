import { Archive, Ban, CircleCheck, CircleX, Clock, Inbox, TriangleAlert, type LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "@/lib/domain/member-status";
import { memberStatusExplanation } from "@/lib/domain/member-status-explanation";

// Tone and icon per status (UI.md "Brand"): green when all is well, blue when something is due or
// waiting, red when it needs attention now, grey when it is closed. The icon is decorative; the
// word carries the meaning, so colour is never the only cue.
const BADGES: Record<MemberStatus, { variant: "money" | "brand" | "danger" | "quiet"; Icon: LucideIcon }> = {
  active: { variant: "money", Icon: CircleCheck },
  grace: { variant: "danger", Icon: TriangleAlert },
  pending_payment: { variant: "brand", Icon: Clock },
  applied: { variant: "brand", Icon: Inbox },
  lapsed: { variant: "quiet", Icon: CircleX },
  suspended: { variant: "danger", Icon: Ban },
  rejected: { variant: "quiet", Icon: CircleX },
  archived: { variant: "quiet", Icon: Archive },
};

/** The tone and icon for a status, for places that show it without a badge (dashboard tiles). */
export function memberStatusStyle(status: MemberStatus) {
  const { variant, Icon } = BADGES[status];
  return { tone: variant, Icon };
}

/**
 * The status as a labelled badge. With `explain` (MEM-07-4), Grace and Lapsed also get one short
 * plain-language sentence under the badge, so they are never told apart by colour alone.
 */
export function MemberStatusBadge({ status, explain = false }: { status: MemberStatus; explain?: boolean }) {
  const { variant, Icon } = BADGES[status];
  const badge = (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {MEMBER_STATUS_LABELS[status]}
    </Badge>
  );
  const explanation = explain ? memberStatusExplanation(status, "officer") : null;
  if (!explanation) return badge;
  return (
    <span className="flex max-w-64 flex-col items-start gap-1">
      {badge}
      <span className="text-xs font-normal break-words whitespace-normal text-muted-foreground">{explanation}</span>
    </span>
  );
}
