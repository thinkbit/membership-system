"use client";

import { useRef, useState, type ReactNode } from "react";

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

type ConfirmDialogProps = {
  /** Id of the <form> the confirm button submits (the dialog is portalled out of the form). */
  formId: string;
  /** Trigger button content (icon + label). */
  trigger: ReactNode;
  /** "destructive" for delete/remove, "outline" for reversible actions such as archive. */
  triggerVariant?: "outline" | "destructive" | "default";
  triggerClassName?: string;
  /** Disables the trigger (e.g. nothing to send); it is always disabled while pending. */
  triggerDisabled?: boolean;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  confirmVariant?: "destructive" | "default";
  pending: boolean;
  /** Optional name/value sent with the confirm button, for forms with more than one action. */
  confirmName?: string;
  confirmValue?: string;
  /**
   * The form's action state. The dialog stays open only for the state it was opened on, so an
   * error from the server closes it and the form shows the message.
   */
  state: unknown;
};

/**
 * Confirmation before an action that is hard to undo (UI.md "Buttons"): delete, archive, reject.
 * Cancel comes first and gets focus; focus returns to the trigger when the dialog closes.
 * Never use window.confirm: it cannot be styled, translated or tested the same way.
 */
export function ConfirmDialog({
  formId,
  trigger,
  triggerVariant = "outline",
  triggerClassName,
  triggerDisabled = false,
  title,
  description,
  confirmLabel,
  pendingLabel,
  confirmVariant = "destructive",
  confirmName,
  confirmValue,
  pending,
  state,
}: ConfirmDialogProps) {
  const [openedOn, setOpenedOn] = useState<{ state: unknown } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const open = openedOn !== null && openedOn.state === state;

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant={triggerVariant}
        className={triggerClassName}
        disabled={pending || triggerDisabled}
        onClick={() => setOpenedOn({ state })}
      >
        {trigger}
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
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 sm:h-9" disabled={pending}>
              Cancel
            </AlertDialogCancel>
            <Button
              type="submit"
              form={formId}
              name={confirmName}
              value={confirmValue}
              variant={confirmVariant} className="h-11 sm:h-9" disabled={pending}>
              {pending ? pendingLabel : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
