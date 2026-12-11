"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

import { deleteCustomField, type DeleteCustomFieldState } from "@/app/(app)/o/[slug]/fields/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormError } from "@/components/form-field";

type DeleteFieldFormProps = {
  slug: string;
  fieldId: string;
  fieldLabel: string;
};

/**
 * Deletes a custom field after a confirmation dialog. The dialog's confirm button submits the form;
 * the server action checks the caller again.
 */
export function DeleteFieldForm({ slug, fieldId, fieldLabel }: DeleteFieldFormProps) {
  const [state, formAction, pending] = useActionState<DeleteCustomFieldState, FormData>(
    deleteCustomField.bind(null, slug, fieldId),
    {},
  );
  const formId = `delete-field-${fieldId}`;

  return (
    <form id={formId} action={formAction} className="space-y-2">
      <FormError message={state.message} />
      <ConfirmDialog
        formId={formId}
        state={state}
        pending={pending}
        triggerVariant="destructive"
        triggerClassName="h-11 sm:h-9"
        trigger={
          <>
            <Trash2 aria-hidden="true" />
            Delete field
          </>
        }
        title={<>Delete the field &ldquo;{fieldLabel}&rdquo;?</>}
        description="The join page stops asking it at once. Answers already given stay saved with past applications and members, and uploaded files stay private."
        confirmLabel="Delete field"
        pendingLabel="Deleting…"
      />
    </form>
  );
}
