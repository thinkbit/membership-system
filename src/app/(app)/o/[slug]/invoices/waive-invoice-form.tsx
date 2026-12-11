"use client";

import { BadgeMinus } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { waiveInvoice, type WaiveInvoiceState } from "@/app/(app)/o/[slug]/invoices/actions";
import { textareaClass } from "@/app/(app)/o/[slug]/payments/review-payment-form";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { REASON_MAX, REASON_MIN } from "@/lib/domain/payments";

/**
 * "Waive" for one open invoice (MEM-06-2): a button opens a short form that needs a reason; the
 * invoice then shows Waived with that reason. The server action and waive_invoice() check again.
 */
export function WaiveInvoiceForm({ slug, invoiceId, invoiceNo }: { slug: string; invoiceId: string; invoiceNo: string }) {
  const [state, formAction, pending] = useActionState<WaiveInvoiceState, FormData>(
    waiveInvoice.bind(null, slug, invoiceId),
    {},
  );
  const [open, setOpen] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const reasonId = `waive-${invoiceId}`;
  const errorId = `${reasonId}-error`;
  const hintId = `${reasonId}-hint`;
  const shownError = reasonError ?? state.errors?.reason;
  // A server error keeps the form open until the officer cancels it.
  const [closedFor, setClosedFor] = useState<WaiveInvoiceState | null>(null);
  const expanded = open || ((!!state.message || !!state.errors) && closedFor !== state);

  if (!expanded) {
    return (
      <Button
        ref={toggleRef}
        type="button"
        variant="outline"
        size="sm"
        className="h-11 sm:h-8"
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        <BadgeMinus aria-hidden="true" />
        Waive<span className="sr-only"> invoice {invoiceNo}</span>
      </Button>
    );
  }

  return (
    <form
      action={formAction}
      noValidate
      className="w-full space-y-2 rounded-md border bg-muted/30 p-3"
      onSubmit={(event) => {
        const reason = (new FormData(event.currentTarget).get("reason")?.toString() ?? "").trim();
        if (reason.length < REASON_MIN) {
          event.preventDefault();
          setReasonError(reason === "" ? "Enter a reason to waive this invoice." : `Use at least ${REASON_MIN} characters.`);
        }
      }}
    >
      {state.message && <FormAlert>{state.message}</FormAlert>}
      <Label htmlFor={reasonId}>Why is invoice {invoiceNo} waived?</Label>
      <textarea
        key={state.reason ?? ""}
        id={reasonId}
        name="reason"
        autoFocus
        defaultValue={state.reason ?? ""}
        rows={2}
        maxLength={REASON_MAX}
        onInput={() => setReasonError(null)}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={[shownError ? errorId : null, hintId].filter(Boolean).join(" ")}
        className={textareaClass}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        Shown on the invoice and in the audit log. The period then counts as covered, like a paid invoice.
      </p>
      {shownError && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {shownError}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" variant="destructive" size="sm" className="h-11 sm:h-8" disabled={pending}>
          {pending ? "Waiving…" : "Waive invoice"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 sm:h-8"
          disabled={pending}
          onClick={() => {
            setOpen(false);
            setClosedFor(state);
            setReasonError(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
