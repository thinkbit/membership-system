"use client";

import { Trash2 } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { deleteCustomField, type DeleteCustomFieldState } from "@/app/(app)/o/[slug]/fields/actions";
import { FormAlert } from "@/components/form-alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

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
  // Open only for the state it was opened on: an error from the server closes it and shows the message.
  const [openedOn, setOpenedOn] = useState<DeleteCustomFieldState | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formId = `delete-field-${fieldId}`;
  const open = openedOn !== null && openedOn === state;

  return (
    <form id={formId} action={formAction} className="space-y-2">
      {state.message && <FormAlert>{state.message}</FormAlert>}
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        className="h-11 text-destructive hover:text-destructive sm:h-9"
        disabled={pending}
        onClick={() => setOpenedOn(state)}
      >
        <Trash2 aria-hidden="true" />
        Delete field
      </Button>

      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !pending) setOpenedOn(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the field &ldquo;{fieldLabel}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              The join page stops asking it at once. Answers already given stay saved with past applications and
              members, and uploaded files stay private.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 sm:h-9" disabled={pending}>
              Cancel
            </AlertDialogCancel>
            {/* Outside the <form> in the DOM (the dialog is portalled), so it names the form. */}
            <Button type="submit" form={formId} variant="destructive" className="h-11 sm:h-9" disabled={pending}>
              {pending ? "Deleting…" : "Delete field"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
