"use client";

import { Camera, CircleCheck, FileText, ImageUp, Trash2, Upload } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";

import { describedBy, FieldError, FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { submitPaymentProof, type SubmitPaymentState } from "@/app/(app)/invoices/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MEMBER_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PROOF_ACCEPT,
  PROOF_MAX_BYTES,
  PROOF_TYPE_MESSAGE,
} from "@/lib/domain/invoices";
import { formatPhp } from "@/lib/domain/money";
import { formatFileSize, proofPreviewKind } from "@/lib/domain/proof-preview";

type Preview = { name: string; size: number; kind: "image" | "pdf"; url: string | null };

/**
 * GCash or bank-transfer proof for one open invoice: method, reference number and a photo,
 * screenshot or PDF. Field ids are prefixed with the invoice id so several forms share the page.
 *
 * MEM-06-4: two pickers. "Choose screenshot or file" opens the gallery / files (on phones the
 * system sheet also offers the camera). "Take a photo" (shown on touch screens) opens the back
 * camera directly. Either way the chosen file is previewed (image thumbnail, or the PDF's name and
 * size) before sending, and "Remove" clears it. The camera photo is moved into the main `proof`
 * input when the browser allows it; otherwise it is sent as `proof_camera` (pickProofFile()).
 *
 * MEM-06-5: "Amount you paid" starts at the balance; a smaller amount is a partial payment and the
 * invoice stays unpaid until the rest is confirmed. More than the balance is refused (here, in the
 * server action and in the database).
 */
export function PaymentProofForm({
  invoiceId,
  invoiceNo,
  balanceCentavos,
}: {
  invoiceId: string;
  invoiceNo: string;
  /** What is left to pay on the invoice (centavos). */
  balanceCentavos: number;
}) {
  const [state, formAction, pending] = useActionState<SubmitPaymentState, FormData>(submitPaymentProof, {});
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  // A new choice replaces the server's message about the previous (or missing) file.
  const [proofChosen, setProofChosen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const errors = state.errors ?? {};
  const proofError = fileError ?? (proofChosen ? undefined : errors.proof);
  const balanceLabel = formatPhp(balanceCentavos);
  const values = state.values ?? { method: "gcash", reference_no: "", amount: balanceLabel.replace("₱", "") };
  const id = (name: string) => `${name}-${invoiceId}`;

  // Free the object URL of the previous preview.
  useEffect(() => {
    const url = preview?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview]);

  // The form remounts after each server reply (key below), which empties the file inputs.
  const [previewFor, setPreviewFor] = useState(state);
  if (previewFor !== state) {
    setPreviewFor(state);
    setPreview(null);
    setFileError(null);
    setProofChosen(false);
  }

  function choose(file: File | undefined, from: "file" | "camera") {
    const other = from === "file" ? cameraRef.current : fileRef.current;
    if (other) other.value = "";
    setProofChosen(true);
    if (!file) {
      setPreview(null);
      setFileError(null);
      return;
    }
    if (from === "camera" && fileRef.current) {
      // Keep one source of truth: move the photo into the main input when the browser allows it.
      try {
        const transfer = new DataTransfer();
        transfer.items.add(file);
        fileRef.current.files = transfer.files;
        if (cameraRef.current) cameraRef.current.value = "";
      } catch {
        // Older browsers: the camera input itself is sent as proof_camera.
      }
    }
    const kind = proofPreviewKind(file);
    setFileError(
      file.size > PROOF_MAX_BYTES ? "The file must be 5 MB or smaller." : kind === null ? PROOF_TYPE_MESSAGE : null,
    );
    setPreview({
      name: file.name || "Photo",
      size: file.size,
      kind: kind === "pdf" ? "pdf" : "image",
      url: kind === "image" ? URL.createObjectURL(file) : null,
    });
    // Let screen reader and keyboard users land on what they picked.
    requestAnimationFrame(() => previewRef.current?.focus());
  }

  function clear() {
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
    setPreview(null);
    setFileError(null);
    fileRef.current?.focus();
  }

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
        <Label htmlFor={id("amount")}>Amount you paid (₱)</Label>
        <Input
          id={id("amount")}
          name="amount"
          defaultValue={values.amount ?? ""}
          inputMode="decimal"
          autoComplete="off"
          className="h-11 sm:h-9 sm:max-w-48"
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={describedBy(id("amount"), !!errors.amount, id("amount-hint"))}
        />
        <p id={id("amount-hint")} className="text-xs text-muted-foreground">
          Up to {balanceLabel}, the balance of {invoiceNo}. You can pay part of it now and the rest later.
        </p>
        <FieldError id={id("amount")} message={errors.amount} />
      </div>

      <div className="space-y-2">
        <Label htmlFor={id("reference_no")}>Reference number</Label>
        <Input
          id={id("reference_no")}
          name="reference_no"
          defaultValue={values.reference_no}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="h-11 sm:h-9"
          aria-invalid={errors.reference_no ? true : undefined}
          aria-describedby={describedBy(id("reference_no"), !!errors.reference_no, id("reference_no-hint"))}
        />
        <p id={id("reference_no-hint")} className="text-xs text-muted-foreground">
          The Ref No. on your GCash receipt or the bank&apos;s transaction reference.
        </p>
        <FieldError id={id("reference_no")} message={errors.reference_no} />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Proof of payment</legend>
        <p id={id("proof-hint")} className="text-xs text-muted-foreground">
          A photo or screenshot of your GCash or bank receipt (JPG or PNG), or a PDF, up to 5 MB. Only you and your
          club&apos;s officers can see it.
        </p>
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          {/* The native file inputs stay in the tab order (visually hidden), so the labels act as their buttons. */}
          <Label
            htmlFor={id("proof")}
            className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-md border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 sm:h-9"
          >
            <ImageUp aria-hidden="true" className="size-4" />
            {preview ? "Choose a different file" : "Choose screenshot or file"}
            <input
              ref={fileRef}
              id={id("proof")}
              name="proof"
              type="file"
              accept={PROOF_ACCEPT}
              className="sr-only"
              onChange={(e) => choose(e.target.files?.[0], "file")}
              aria-invalid={proofError ? true : undefined}
              aria-describedby={describedBy(id("proof"), !!proofError, id("proof-hint"))}
            />
          </Label>
          <Label
            htmlFor={id("proof_camera")}
            className="hidden h-11 cursor-pointer items-center justify-center gap-2 rounded-md border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 pointer-coarse:inline-flex sm:h-9"
          >
            <Camera aria-hidden="true" className="size-4" />
            Take a photo
            <input
              ref={cameraRef}
              id={id("proof_camera")}
              name="proof_camera"
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              className="sr-only"
              onChange={(e) => choose(e.target.files?.[0], "camera")}
              aria-describedby={id("proof-hint")}
            />
          </Label>
        </div>

        {preview && (
          <div
            ref={previewRef}
            tabIndex={-1}
            role="group"
            aria-label={`Selected proof for invoice ${invoiceNo}`}
            className="flex items-start gap-3 rounded-md border bg-muted/40 p-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {preview.url ? (
              // A local object URL of the chosen photo: next/image cannot optimise it.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.url}
                alt={`Preview of ${preview.name}`}
                className="h-28 w-20 shrink-0 rounded border bg-background object-contain sm:h-36 sm:w-28"
              />
            ) : (
              <span className="flex h-28 w-20 shrink-0 items-center justify-center rounded border bg-background sm:h-36 sm:w-28">
                <FileText aria-hidden="true" className="size-8 text-muted-foreground" />
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-1 text-sm">
              <p className="font-medium break-all">{preview.name}</p>
              <p className="text-xs text-muted-foreground">
                {preview.kind === "pdf" ? "PDF" : "Image"} · {formatFileSize(preview.size)}
              </p>
              <Button type="button" variant="ghost" size="sm" className="-ml-2 h-11 sm:h-8" onClick={clear}>
                <Trash2 aria-hidden="true" />
                Remove<span className="sr-only"> {preview.name}</span>
              </Button>
            </div>
          </div>
        )}
        <FieldError id={id("proof")} message={proofError ?? undefined} />
      </fieldset>

      <Button type="submit" className="h-11 w-full sm:h-9 sm:w-auto" disabled={pending || !!fileError}>
        <Upload aria-hidden="true" />
        {pending ? "Sending…" : `Send proof for ${invoiceNo}`}
      </Button>
    </form>
  );
}
