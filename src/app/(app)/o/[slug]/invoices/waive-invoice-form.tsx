"use client";

import { BadgeMinus } from "lucide-react";
import { useActionState, useState } from "react";

import { waiveInvoice, type WaiveInvoiceState } from "@/app/(app)/o/[slug]/invoices/actions";
import { textareaClass } from "@/app/(app)/o/[slug]/payments/review-payment-form";
import { FormAlert } from "@/components/form-alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { REASON_MAX, REASON_MIN } from "@/lib/domain/payments";

type WaiveInvoiceFormProps = {
  slug: string;
  invoiceId: string;
  invoiceNo: string;
  memberName: string;
  /** formatPhp() of the invoice amount, e.g. "₱1,250.00". */
  amountLabel: string;
};

/**
 * "Waive INV-00012" for one open invoice (MEM-06-2, MEM-06-4). The button names the invoice and
 * opens a confirmation dialog that says what waiving does and asks for the reason; "Waive invoice"
 * in the dialog submits. Focus returns to the button on Cancel / Escape. A server error keeps the
 * dialog open with the message. The server action and waive_invoice() check everything again.
 */
export function WaiveInvoiceForm({ slug, invoiceId, invoiceNo, memberName, amountLabel }: WaiveInvoiceFormProps) {
  const [state, formAction, pending] = useActionState<WaiveInvoiceState, FormData>(
    waiveInvoice.bind(null, slug, invoiceId),
    {},
  );
  const [open, setOpen] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const reasonId = `waive-${invoiceId}`;
  const errorId = `${reasonId}-error`;
  const hintId = `${reasonId}-hint`;
  const shownError = reasonError ?? state.errors?.reason;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setReasonError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-11 sm:h-8">
          <BadgeMinus aria-hidden="true" />
          Waive {invoiceNo}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form
          action={formAction}
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            const reason = (new FormData(event.currentTarget).get("reason")?.toString() ?? "").trim();
            if (reason.length < REASON_MIN) {
              event.preventDefault();
              setReasonError(
                reason === "" ? "Enter a reason to waive this invoice." : `Use at least ${REASON_MIN} characters.`,
              );
              document.getElementById(reasonId)?.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Waive invoice {invoiceNo}?</AlertDialogTitle>
            <AlertDialogDescription>
              {memberName} will not need to pay {amountLabel}. The period counts as covered, like a paid invoice, so the
              membership is extended. A waived invoice cannot be reopened.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {state.message && <FormAlert>{state.message}</FormAlert>}
          <div className="space-y-2">
            <Label htmlFor={reasonId}>Reason for waiving {invoiceNo}</Label>
            <textarea
              key={state.reason ?? ""}
              id={reasonId}
              name="reason"
              defaultValue={state.reason ?? ""}
              rows={3}
              maxLength={REASON_MAX}
              required
              onInput={() => setReasonError(null)}
              aria-invalid={shownError ? true : undefined}
              aria-describedby={[shownError ? errorId : null, hintId].filter(Boolean).join(" ")}
              className={textareaClass}
            />
            <p id={hintId} className="text-xs text-muted-foreground">
              Shown on the invoice and saved in the audit log, e.g. &quot;Board approved a hardship waiver.&quot;
            </p>
            {shownError && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {shownError}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 sm:h-9" disabled={pending}>
              Cancel
            </AlertDialogCancel>
            <Button type="submit" variant="destructive" className="h-11 sm:h-9" disabled={pending}>
              {pending ? "Waiving…" : `Waive ${invoiceNo}`}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
