"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

import { deleteTemplate, type DeleteTemplateState } from "@/app/(app)/o/[slug]/templates/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormError } from "@/components/form-field";

/** Delete a template after a confirmation dialog. Emails already queued keep their text. */
export function DeleteTemplateForm({ slug, templateId, name }: { slug: string; templateId: string; name: string }) {
  const [state, formAction, pending] = useActionState<DeleteTemplateState, FormData>(
    deleteTemplate.bind(null, slug, templateId),
    {},
  );
  const formId = `delete-template-${templateId}`;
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
            Delete template
          </>
        }
        title={<>Delete the template &ldquo;{name}&rdquo;?</>}
        description="It can no longer be sent. Emails already in the outbox keep their text."
        confirmLabel="Delete template"
        pendingLabel="Deleting…"
      />
    </form>
  );
}
