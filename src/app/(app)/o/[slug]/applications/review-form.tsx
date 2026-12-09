"use client";

import { Check, X } from "lucide-react";
import { useActionState } from "react";

import { reviewApplication, type ReviewFormState } from "@/app/(app)/o/[slug]/applications/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { REVIEW_NOTE_MAX_LENGTH } from "@/lib/domain/application-review";
import { cn } from "@/lib/utils";

type ReviewFormProps = {
  slug: string;
  applicationId: string;
  applicantName: string;
};

/** Approve / reject buttons with a note. The note is required to reject and goes in the email. */
export function ReviewForm({ slug, applicationId, applicantName }: ReviewFormProps) {
  const [state, formAction, pending] = useActionState<ReviewFormState, FormData>(
    reviewApplication.bind(null, slug, applicationId),
    {},
  );
  const notesId = `notes-${applicationId}`;
  const errorId = `${notesId}-error`;
  const hintId = `${notesId}-hint`;

  return (
    <form action={formAction} className="space-y-3" noValidate>
      {state.message && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {state.message}
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor={notesId}>Note (required to reject)</Label>
        <textarea
          // Re-mount with what was typed after a rejected decision.
          key={state.notes ?? ""}
          id={notesId}
          name="notes"
          defaultValue={state.notes ?? ""}
          rows={2}
          maxLength={REVIEW_NOTE_MAX_LENGTH}
          aria-invalid={state.errors?.notes ? true : undefined}
          aria-describedby={[state.errors?.notes ? errorId : null, hintId].filter(Boolean).join(" ")}
          className={cn(
            "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground md:text-sm dark:bg-input/30",
            "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
          )}
        />
        <p id={hintId} className="text-xs text-muted-foreground">
          Saved with the decision. A rejection email includes it, so write it for the applicant.
        </p>
        {state.errors?.notes && (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {state.errors.notes}
          </p>
        )}
        {state.errors?.decision && (
          <p role="alert" className="text-sm text-destructive">
            {state.errors.decision}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="submit"
          name="decision"
          value="approve"
          disabled={pending}
          aria-label={`Approve ${applicantName}`}
        >
          <Check aria-hidden="true" />
          {pending ? "Saving…" : "Approve"}
        </Button>
        <Button
          type="submit"
          name="decision"
          value="reject"
          variant="outline"
          disabled={pending}
          aria-label={`Reject ${applicantName}`}
          className="text-destructive hover:text-destructive"
        >
          <X aria-hidden="true" />
          Reject
        </Button>
      </div>
    </form>
  );
}
