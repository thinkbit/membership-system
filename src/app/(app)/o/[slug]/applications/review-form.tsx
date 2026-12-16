"use client";

import { Check, X } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { reviewApplication, type ReviewFormState } from "@/app/(app)/o/[slug]/applications/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { REJECT_NOTE_REQUIRED_MESSAGE, REVIEW_NOTE_MAX_LENGTH } from "@/lib/domain/application-review";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, FieldHint } from "@/components/form-field";

type ReviewFormProps = {
  slug: string;
  applicationId: string;
  applicantName: string;
  /** Level and dues as shown on the card, e.g. "Associate · ₱300.00 / year". */
  levelLabel?: string;
  /** MEM-03-5: the first invoice amount, e.g. "₱600.00 (pro-rated: 6 of 12 months, to 31 December 2026)". */
  firstInvoiceLabel?: string;
};

type Decision = "approve" | "reject";

/**
 * Approve / reject buttons with a note (MEM-04-2, confirmation added in MEM-04-4). Each button opens
 * a confirmation dialog that says what will happen; the dialog's confirm button submits the form.
 * Reject needs a note first: with an empty note the field shows the error and gets focus instead.
 * The server action checks everything again.
 */
export function ReviewForm({ slug, applicationId, applicantName, levelLabel, firstInvoiceLabel }: ReviewFormProps) {
  const [state, formAction, pending] = useActionState<ReviewFormState, FormData>(
    reviewApplication.bind(null, slug, applicationId),
    {},
  );
  // The dialog stays open only for the state it was opened on: when the action returns a new
  // state (an error message; on success the page reloads), it closes and focus returns to the button.
  const [dialog, setDialog] = useState<{ decision: Decision; note: string; state: ReviewFormState } | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  // The dialog is opened from code, not a Radix trigger, so focus is returned by hand on close.
  const approveRef = useRef<HTMLButtonElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const lastDecision = useRef<Decision>("approve");

  const formId = `review-${applicationId}`;
  const notesId = `notes-${applicationId}`;
  const errorId = `${notesId}-error`;
  const hintId = `${notesId}-hint`;
  const notesError = noteError ?? state.errors?.notes;
  const open = dialog !== null && dialog.state === state ? dialog.decision : null;

  function confirm(decision: Decision) {
    const note = notesRef.current?.value.trim() ?? "";
    if (decision === "reject" && note === "") {
      setNoteError(REJECT_NOTE_REQUIRED_MESSAGE);
      notesRef.current?.focus();
      return;
    }
    setNoteError(null);
    lastDecision.current = decision;
    setDialog({ decision, note, state });
  }

  return (
    <form id={formId} action={formAction} className="space-y-3" noValidate>
      {state.message && (
        <Notice tone="error">{state.message}</Notice>
      )}
      <div className="space-y-2">
        <Label htmlFor={notesId}>Note (required to reject)</Label>
        <Textarea
          // Re-mount with what was typed after a rejected decision.
          key={state.notes ?? ""}
          ref={notesRef}
          id={notesId}
          name="notes"
          defaultValue={state.notes ?? ""}
          rows={2}
          maxLength={REVIEW_NOTE_MAX_LENGTH}
          onInput={() => setNoteError(null)}
          aria-invalid={notesError ? true : undefined}
          aria-describedby={[notesError ? errorId : null, hintId].filter(Boolean).join(" ")}
          className="min-h-11"
        />
        <FieldHint id={hintId}>
          Saved with the decision. A rejection email includes it, so write it for the applicant.
        </FieldHint>
        <FieldError id={notesId} message={notesError} />
        <FieldError id={`decision-${applicationId}`} message={state.errors?.decision} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          ref={approveRef}
          type="button"
          className="h-11 sm:h-9"
          disabled={pending}
          onClick={() => confirm("approve")}
        >
          <Check aria-hidden="true" />
          Approve<span className="sr-only"> {applicantName}</span>
        </Button>
        <Button
          ref={rejectRef}
          type="button"
          variant="outline"
          className="h-11 text-destructive hover:text-destructive sm:h-9"
          disabled={pending}
          onClick={() => confirm("reject")}
        >
          <X aria-hidden="true" />
          Reject<span className="sr-only"> {applicantName}</span>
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
            (lastDecision.current === "reject" ? rejectRef : approveRef).current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {open === "reject" ? `Reject ${applicantName}'s application?` : `Approve ${applicantName}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {open === "reject"
                ? "The application is closed and the applicant gets an email with your note."
                : `This adds ${applicantName} as a member with the next member number, opens their first invoice${
                    levelLabel ? ` (${levelLabel})` : ""
                  }${firstInvoiceLabel ? ` for ${firstInvoiceLabel}` : ""} and queues the welcome email.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {open === "reject" && dialog && (
            <blockquote className="rounded-md border-l-4 bg-muted px-3 py-2 text-sm break-words whitespace-pre-line">
              {dialog.note}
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
              {pending ? "Saving…" : open === "reject" ? "Reject application" : "Approve"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
