"use client";

import { Send } from "lucide-react";
import { useActionState } from "react";

import { sendBoardReminders, type BoardReminderState } from "@/app/(app)/o/[slug]/renewals/board/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { boardAudience, boardReminderButtonLabel, type BoardSegment } from "@/lib/domain/renewals-board";

/**
 * "Send reminder to 12 members in grace": asks for confirmation, then queues one reminder email
 * per member in the list and announces how many were queued.
 */
export function BoardReminderForm({ slug, segment, count }: { slug: string; segment: BoardSegment; count: number }) {
  const [state, formAction, pending] = useActionState<BoardReminderState, FormData>(
    sendBoardReminders.bind(null, slug, segment),
    {},
  );
  const formId = `board-reminder-${segment}`;
  const label = boardReminderButtonLabel(segment, count);

  return (
    <form id={formId} action={formAction} className="space-y-3">
      <ConfirmDialog
        formId={formId}
        state={state}
        pending={pending}
        triggerVariant="default"
        triggerClassName="h-auto min-h-11 w-full whitespace-normal text-left sm:min-h-9"
        triggerDisabled={count === 0}
        trigger={
          <>
            <Send aria-hidden="true" />
            {label}
          </>
        }
        title="Send renewal reminders?"
        description={`This queues one reminder email for each of the ${boardAudience(segment, count)}, with their expiry date and open amount. The emails go to the Outbox; no real email is sent. Sending again queues another reminder.`}
        confirmLabel={label}
        pendingLabel="Queuing…"
        confirmVariant="default"
      />
      <div aria-live="polite">
        {state.message &&
          (state.ok ? <Notice tone="success">{state.message}</Notice> : <Notice tone="error">{state.message}</Notice>)}
      </div>
    </form>
  );
}
