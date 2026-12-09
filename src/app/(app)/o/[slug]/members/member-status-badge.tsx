import { Badge } from "@/components/ui/badge";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "@/lib/domain/member-status";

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

export function MemberStatusBadge({ status }: { status: MemberStatus }) {
  return <Badge variant={VARIANTS[status]}>{MEMBER_STATUS_LABELS[status]}</Badge>;
}
