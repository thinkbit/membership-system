"use client";

import { Check, X } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { reviewPayment, type ReviewPaymentState } from "@/app/(app)/o/[slug]/payments/actions";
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
import { Label } from "@/components/ui/label";
import { REASON_MAX, REASON_MIN } from "@/lib/domain/payments";
import { cn } from "@/lib/utils";

type Decision = "confirm" | "reject";

type ReviewPaymentFormProps = {
  slug: string;
  paymentId: string;
  memberName: string;
  invoiceNo: string;
  amountLabel: string;
  /** What confirming does to the membership, e.g. "Ana becomes active until 31 Dec 2027." */
  confirmEffect: string;
  /**
   * MEM-06-5: the balance left after confirming a partial payment (e.g. "₱700.00"). When set, the
   * dialog says the invoice stays unpaid instead of being marked paid.
   */
  balanceAfterLabel?: string;
};

export const textareaClass = cn(
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground md:text-sm dark:bg-input/30",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
  "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
);

/**
 * Confirm / reject buttons for one pending payment (MEM-06-2). Each opens a dialog that says what
 * will happen; its button submits the form. Rejecting needs a reason first (it is emailed to the
 * member). The server action checks everything again.
 */
export function ReviewPaymentForm({
  slug,
  paymentId,
  memberName,
  invoiceNo,
  amountLabel,
  confirmEffect,
  balanceAfterLabel,
}: ReviewPaymentFormProps) {
  const [state, formAction, pending] = useActionState<ReviewPaymentState, FormData>(
    reviewPayment.bind(null, slug, paymentId),
    {},
  );
  const [dialog, setDialog] = useState<{ decision: Decision; reason: string; state: ReviewPaymentState } | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const lastDecision = useRef<Decision>("confirm");

  const formId = `review-${paymentId}`;
  const reasonId = `reason-${paymentId}`;
  const errorId = `${reasonId}-error`;
  const hintId = `${reasonId}-hint`;
  const shownReasonError = reasonError ?? state.errors?.reason;
  const open = dialog !== null && dialog.state === state ? dialog.decision : null;

  function ask(decision: Decision) {
    const reason = reasonRef.current?.value.trim() ?? "";
    if (decision === "reject" && reason.length < REASON_MIN) {
      setReasonError(reason === "" ? "Enter a reason to reject this payment." : `Use at least ${REASON_MIN} characters.`);
      reasonRef.current?.focus();
      return;
    }
    setReasonError(null);
    lastDecision.current = decision;
    setDialog({ decision, reason, state });
  }

  return (
    <form id={formId} action={formAction} className="space-y-3" noValidate>
      {state.message && <FormAlert>{state.message}</FormAlert>}
      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason for rejecting {invoiceNo} (only needed to reject)</Label>
        <textarea
          key={state.reason ?? ""}
          ref={reasonRef}
          id={reasonId}
          name="reason"
          defaultValue={state.reason ?? ""}
          rows={2}
          maxLength={REASON_MAX}
          onInput={() => setReasonError(null)}
          aria-invalid={shownReasonError ? true : undefined}
          aria-describedby={[shownReasonError ? errorId : null, hintId].filter(Boolean).join(" ")}
          className={textareaClass}
        />
        <p id={hintId} className="text-xs text-muted-foreground">
          The member gets an email with this reason, e.g. &quot;The amount does not match the invoice.&quot;
        </p>
        {shownReasonError && (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {shownReasonError}
          </p>
        )}
        {state.errors?.decision && (
          <p role="alert" className="text-sm text-destructive">
            {state.errors.decision}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button ref={confirmRef} type="button" className="h-11 sm:h-9" disabled={pending} onClick={() => ask("confirm")}>
          <Check aria-hidden="true" />
          Confirm payment for {invoiceNo}
          <span className="sr-only"> from {memberName}</span>
        </Button>
        <Button
          ref={rejectRef}
          type="button"
          variant="outline"
          className="h-11 text-destructive hover:text-destructive sm:h-9"
          disabled={pending}
          onClick={() => ask("reject")}
        >
          <X aria-hidden="true" />
          Reject payment for {invoiceNo}
          <span className="sr-only"> from {memberName}</span>
        </Button>
      </div>

      <AlertDialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next && !pending) setDialog(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (lastDecision.current === "reject" ? rejectRef : confirmRef).current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {open === "reject"
                ? `Reject the payment for ${invoiceNo}?`
                : `Confirm ${amountLabel} from ${memberName} for ${invoiceNo}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {open === "reject"
                ? `Invoice ${invoiceNo} stays unpaid and ${memberName} can send a new proof. They get an email with this reason:`
                : balanceAfterLabel
                  ? `This is a partial payment. A receipt is issued with the next receipt number and invoice ${invoiceNo} stays unpaid with a balance of ${balanceAfterLabel}. The membership changes when the balance is paid.`
                  : `Invoice ${invoiceNo} is marked paid and a receipt is issued with the next receipt number. ${confirmEffect}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {open === "reject" && dialog && (
            <blockquote className="rounded-md border-l-4 bg-muted px-3 py-2 text-sm break-words whitespace-pre-line">
              {dialog.reason}
            </blockquote>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 sm:h-9" disabled={pending}>
              Cancel
            </AlertDialogCancel>
            {/* Outside the <form> in the DOM (the dialog is portalled), so it names the form. */}
            <Button
              type="submit"
              form={formId}
              name="decision"
              value={open ?? undefined}
              variant={open === "reject" ? "destructive" : "default"}
              className="h-11 sm:h-9"
              disabled={pending}
            >
              {pending ? "Saving…" : open === "reject" ? `Reject payment for ${invoiceNo}` : `Confirm payment for ${invoiceNo}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
