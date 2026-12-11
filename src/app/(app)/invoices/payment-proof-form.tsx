"use client";

import { CircleCheck, Upload } from "lucide-react";
import { useActionState, useState } from "react";

import { describedBy, FieldError, FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { submitPaymentProof, type SubmitPaymentState } from "@/app/(app)/invoices/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MEMBER_PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PROOF_ACCEPT, PROOF_MAX_BYTES } from "@/lib/domain/invoices";

/**
 * GCash or bank-transfer proof for one open invoice: method, reference number and a screenshot
 * (or PDF). Field ids are prefixed with the invoice id so several forms can share the page.
 */
export function PaymentProofForm({ invoiceId }: { invoiceId: string }) {
  const [state, formAction, pending] = useActionState<SubmitPaymentState, FormData>(submitPaymentProof, {});
  const [fileError, setFileError] = useState<string | null>(null);
  const errors = state.errors ?? {};
  const proofError = fileError ?? errors.proof;
  const values = state.values ?? { method: "gcash", reference_no: "" };
  const id = (name: string) => `${name}-${invoiceId}`;

  if (state.ok) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
        {state.message}
      </p>
    );
  }

  return (
    <form key={JSON.stringify(state)} action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="invoice_id" value={invoiceId} />
      <FormError message={state.message} />

      <fieldset
        className="space-y-2"
        aria-invalid={errors.method ? true : undefined}
        aria-describedby={describedBy(id("method"), !!errors.method)}
      >
        <legend className="text-sm font-medium">How did you pay?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {MEMBER_PAYMENT_METHODS.map((method) => (
            <label
              key={method}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 sm:min-h-9"
            >
              <input
                type="radio"
                name="method"
                value={method}
                defaultChecked={values.method === method}
                className="size-4 accent-primary outline-none"
              />
              {PAYMENT_METHOD_LABELS[method]}
            </label>
          ))}
        </div>
        <FieldError id={id("method")} message={errors.method} />
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={id("reference_no")}>Reference number</Label>
        <Input
          id={id("reference_no")}
          name="reference_no"
          defaultValue={values.reference_no}
          autoComplete="off"
          autoCapitalize="characters"
          className="h-11 sm:h-9"
          aria-invalid={errors.reference_no ? true : undefined}
          aria-describedby={describedBy(id("reference_no"), !!errors.reference_no, id("reference_no-hint"))}
        />
        <p id={id("reference_no-hint")} className="text-xs text-muted-foreground">
          The Ref No. on your GCash receipt or the bank&apos;s transaction reference.
        </p>
        <FieldError id={id("reference_no")} message={errors.reference_no} />
      </div>

      <div className="space-y-2">
        <Label htmlFor={id("proof")}>Screenshot of your payment</Label>
        <Input
          id={id("proof")}
          name="proof"
          type="file"
          accept={PROOF_ACCEPT}
          onChange={(e) => {
            const file = e.target.files?.[0];
            setFileError(file && file.size > PROOF_MAX_BYTES ? "The file must be 5 MB or smaller." : null);
          }}
          className="h-11 sm:h-9"
          aria-invalid={proofError ? true : undefined}
          aria-describedby={describedBy(id("proof"), !!proofError, id("proof-hint"))}
        />
        <p id={id("proof-hint")} className="text-xs text-muted-foreground">
          JPG, PNG, WebP or PDF, up to 5 MB. Only you and your club&apos;s officers can see it.
        </p>
        <FieldError id={id("proof")} message={proofError ?? undefined} />
      </div>

      <Button type="submit" className="h-11 w-full sm:h-9 sm:w-auto" disabled={pending || !!fileError}>
        <Upload aria-hidden="true" />
        {pending ? "Sending…" : "Send proof of payment"}
      </Button>
    </form>
  );
}
