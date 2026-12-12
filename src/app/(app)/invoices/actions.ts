"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/session";
import {
  parseSubmitPayment,
  PAYMENT_PROOFS_BUCKET,
  PROOF_TYPE_MESSAGE,
  paymentProofPath,
  pickProofFile,
  sniffProofType,
  submitPaymentErrorMessage,
  validateProofFile,
  type SubmitPaymentFieldErrors,
  type SubmitPaymentValues,
} from "@/lib/domain/invoices";
import { invoiceBalance, parsePaymentAmount } from "@/lib/domain/partial-payments";
import { createClient } from "@/lib/supabase/server";

export type SubmitPaymentState = {
  ok?: boolean;
  message?: string;
  errors?: SubmitPaymentFieldErrors;
  values?: Omit<SubmitPaymentValues, "invoice_id"> & { amount?: string };
};

const GENERIC_ERROR = "We could not submit your payment. Please try again.";

/*
 * Member payment proof (MEM-06-1). Server actions are public POST endpoints: the invoice id comes
 * from the form and is untrusted, so the invoice is looked up through the caller's own member rows
 * (members.profile_id = caller) before anything is uploaded. The proof goes to
 * payment-proofs/<org_id>/<member_id>/<uuid>.<ext> (no client file name); the type is read from
 * the bytes. membership.submit_payment() checks ownership, the open status, the pending proof,
 * the reference number and the file again. MEM-06-5: the amount is at most the invoice's balance
 * (checked here before uploading and again by the database).
 */
export async function submitPaymentProof(_prev: SubmitPaymentState, formData: FormData): Promise<SubmitPaymentState> {
  const user = await requireUser();
  const raw: SubmitPaymentValues = {
    invoice_id: formData.get("invoice_id")?.toString() ?? "",
    method: formData.get("method")?.toString() ?? "",
    reference_no: formData.get("reference_no")?.toString() ?? "",
  };
  const amountRaw = formData.get("amount")?.toString() ?? "";
  const values = { method: raw.method, reference_no: raw.reference_no, amount: amountRaw };

  const parsed = parseSubmitPayment(raw);
  const errors: SubmitPaymentFieldErrors = parsed.ok ? {} : { ...parsed.errors };

  const file = pickProofFile(formData);
  let bytes: Uint8Array | null = null;
  if (!file) {
    errors.proof = "Choose the screenshot or PDF of your payment.";
  } else {
    bytes = new Uint8Array(await file.arrayBuffer());
    const problem = validateProofFile(file, bytes);
    if (problem) errors.proof = problem;
  }
  if (errors.invoice_id) return { ok: false, message: "That invoice was not found. Reload the page.", values };
  if (!parsed.ok || Object.keys(errors).length > 0 || !bytes) return { ok: false, errors, values };
  const mime = sniffProofType(bytes);
  if (!mime) return { ok: false, errors: { proof: PROOF_TYPE_MESSAGE }, values };

  const supabase = await createClient();

  // Ownership and state checks before uploading (members cannot delete a proof once uploaded).
  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .select("id, org_id, member_id, status, amount_centavos")
    .eq("id", parsed.data.invoice_id)
    .maybeSingle();
  if (invoiceError) return { ok: false, message: GENERIC_ERROR, values };
  const { data: member, error: memberError } = invoice
    ? await supabase
        .from("members")
        .select("id")
        .eq("org_id", invoice.org_id)
        .eq("id", invoice.member_id)
        .eq("profile_id", user.id)
        .maybeSingle()
    : { data: null, error: null };
  if (memberError) return { ok: false, message: GENERIC_ERROR, values };
  if (!invoice || !member) return { ok: false, message: submitPaymentErrorMessage({ hint: "invoice_not_found" }).message, values };
  if (invoice.status !== "open") {
    return { ok: false, message: submitPaymentErrorMessage({ hint: "invoice_not_open" }).message, values };
  }

  const { data: invoicePayments, error: paymentsError } = await supabase
    .from("payments")
    .select("status, amount_centavos")
    .eq("org_id", invoice.org_id)
    .eq("invoice_id", invoice.id)
    .in("status", ["pending", "confirmed"]);
  if (paymentsError) return { ok: false, message: GENERIC_ERROR, values };
  if ((invoicePayments ?? []).some((p) => p.status === "pending")) {
    return { ok: false, message: submitPaymentErrorMessage({ hint: "payment_pending" }).message, values };
  }

  // MEM-06-5: the member may pay part of the balance (empty = all of it), never more.
  const { balanceCentavos } = invoiceBalance(
    invoice.amount_centavos,
    (invoicePayments ?? []).map((p) => ({ status: p.status, amountCentavos: p.amount_centavos })),
  );
  const amount = parsePaymentAmount(amountRaw, balanceCentavos);
  if (!amount.ok) return { ok: false, errors: { amount: amount.message }, values };

  const path = paymentProofPath(invoice.org_id, invoice.member_id, randomUUID(), mime);
  const { error: uploadError } = await supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .upload(path, bytes, { contentType: mime, upsert: false });
  if (uploadError) return { ok: false, errors: { proof: "We could not upload your file. Please try again." }, values };

  const { error } = await supabase.rpc("submit_payment", {
    invoice: invoice.id,
    method: parsed.data.method,
    reference_no: parsed.data.reference_no,
    proof_path: path,
    amount_centavos: amount.centavos,
  });
  if (error) {
    if (!error.hint) console.error("submit_payment failed", error.code);
    const mapped = submitPaymentErrorMessage(error);
    return mapped.field
      ? { ok: false, errors: { [mapped.field]: mapped.message }, values }
      : { ok: false, message: mapped.message, values };
  }

  revalidatePath("/invoices");
  revalidatePath("/");
  return { ok: true, message: "Thanks! Your proof was sent. The invoice stays unpaid until the treasurer confirms it." };
}
