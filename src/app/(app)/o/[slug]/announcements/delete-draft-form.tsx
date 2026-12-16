"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

import { deleteAnnouncementDraft, type DeleteAnnouncementState } from "@/app/(app)/o/[slug]/announcements/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormError } from "@/components/form-field";

/** Delete a draft announcement after a confirmation dialog. */
export function DeleteDraftForm({ slug, announcementId }: { slug: string; announcementId: string }) {
  const [state, formAction, pending] = useActionState<DeleteAnnouncementState, FormData>(
    deleteAnnouncementDraft.bind(null, slug, announcementId),
    {},
  );
  const formId = `delete-announcement-${announcementId}`;
  return (
    <form id={formId} action={formAction} className="space-y-2">
      <FormError message={state.message} />
      <ConfirmDialog
        formId={formId}
        state={state}
        pending={pending}
        triggerVariant="destructive"
        trigger={
          <>
            <Trash2 aria-hidden="true" />
            Delete draft
          </>
        }
        title="Delete this draft?"
        description="The draft is removed for good. Nothing was sent."
        confirmLabel="Delete draft"
        pendingLabel="Deleting…"
      />
    </form>
  );
}
