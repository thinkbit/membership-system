import { MailPlus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { INVITE_ROLE_LABELS } from "@/lib/domain/organization-settings";
import { formatManilaDate } from "@/lib/dates";
import type { PendingInvite } from "@/lib/org-officers";

/** Pending officer invitations, or an empty state when there are none. */
export function InvitesList({ invites }: { invites: PendingInvite[] }) {
  if (invites.length === 0) {
    return (
      <EmptyState
        icon={MailPlus}
        headingLevel="h3"
        title="No pending invitations"
        description="Invited officers show up here until they sign in with the invited email address."
        className="py-8"
      />
    );
  }
  return (
    <ul className="divide-y rounded-xl border bg-card" aria-label="Pending invitations">
      {invites.map((invite) => (
        <li key={invite.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1 truncate font-medium">{invite.email}</span>
          <Badge variant="secondary">{INVITE_ROLE_LABELS[invite.role as keyof typeof INVITE_ROLE_LABELS] ?? invite.role}</Badge>
          <span className="text-xs text-muted-foreground">Invited {formatManilaDate(invite.createdAt)}</span>
        </li>
      ))}
    </ul>
  );
}
