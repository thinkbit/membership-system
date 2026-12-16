import { Badge } from "@/components/ui/badge";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "@/lib/domain/member-status";
import { memberStatusExplanation } from "@/lib/domain/member-status-explanation";

const VARIANTS: Record<MemberStatus, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  grace: "secondary",
  pending_payment: "secondary",
  applied: "outline",
  lapsed: "destructive",
  suspended: "destructive",
  rejected: "outline",
  archived: "outline",
};

/**
 * The status as a labelled badge. With `explain` (MEM-07-4), Grace and Lapsed also get one short
 * plain-language sentence under the badge, so they are never told apart by colour alone.
 */
export function MemberStatusBadge({ status, explain = false }: { status: MemberStatus; explain?: boolean }) {
  const badge = <Badge variant={VARIANTS[status]}>{MEMBER_STATUS_LABELS[status]}</Badge>;
  const explanation = explain ? memberStatusExplanation(status, "officer") : null;
  if (!explanation) return badge;
  return (
    <span className="flex max-w-64 flex-col items-start gap-1">
      {badge}
      <span className="text-xs font-normal break-words whitespace-normal text-muted-foreground">{explanation}</span>
    </span>
  );
}
