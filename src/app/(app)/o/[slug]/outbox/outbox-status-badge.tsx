import { Badge } from "@/components/ui/badge";
import { OUTBOX_STATUS_LABELS, type OutboxStatus } from "@/lib/domain/outbox";

/** Status of an outbox row. "Queued (simulated)": nothing is ever delivered to a real inbox. */
export function OutboxStatusBadge({ status }: { status: OutboxStatus }) {
  return (
    <Badge variant={status === "failed" ? "destructive" : status === "sent" ? "default" : "secondary"} className="w-fit">
      {OUTBOX_STATUS_LABELS[status]}
    </Badge>
  );
}
