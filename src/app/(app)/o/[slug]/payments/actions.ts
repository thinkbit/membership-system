"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canReviewPayments,
  fieldErrors,
  parseConfirmPaymentResult,
  reviewPaymentErrorMessage,
  reviewPaymentSchema,
} from "@/lib/domain/payments";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type ReviewPaymentState = {
  message?: string;
  errors?: { reason?: string; decision?: string };
  reason?: string;
};

/*
 * Server actions are public POST endpoints and arguments bound with .bind() come back from the
 * browser, so the slug and payment id are untrusted and checked here. The org comes from the slug
 * lookup (which also enforces officer 2FA); the payment must be a pending payment of that org.
 * membership.confirm_payment() / reject_payment() check the role and the state again and do all
 * the writes in one transaction.
 */
const slugArgSchema = z.string();
const paymentIdSchema = z.uuid();

/** Confirms or rejects one pending payment (owners, admins and treasurers). */
export async function reviewPayment(
  slug: unknown,
  paymentId: unknown,
  _prev: ReviewPaymentState,
  formData: FormData,
): Promise<ReviewPaymentState> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canReviewPayments(org.access)) forbidden();

  const reason = typeof formData?.get === "function" ? (formData.get("reason")?.toString() ?? "") : "";
  const id = paymentIdSchema.safeParse(paymentId);
  if (!id.success || !(formData instanceof FormData)) {
    return { message: "That request was not valid. Reload the page and try again.", reason };
  }

  const decision = formData.get("decision")?.toString() ?? "";
  const parsed = reviewPaymentSchema.safeParse(
    decision === "reject" ? { decision, payment_id: id.data, reason } : { decision, payment_id: id.data },
  );
  if (!parsed.success) {
    const errors = fieldErrors<"reason" | "decision">(parsed.error);
    return { errors: { reason: errors.reason, decision: errors.decision ? "Choose confirm or reject." : undefined }, reason };
  }

  const supabase = await createClient();
  const { data: payment, error: loadError } = await supabase
    .from("payments")
    .select("id, status")
    .eq("org_id", org.id)
    .eq("id", id.data)
    .maybeSingle();
  if (loadError) return { message: "We could not load the payment. Please try again.", reason };
  if (!payment) return { message: reviewPaymentErrorMessage({ hint: "payment_not_found" }).message, reason };
  if (payment.status !== "pending") {
    return { message: reviewPaymentErrorMessage({ hint: "payment_not_pending", details: payment.status }).message, reason };
  }

  const { data, error } =
    parsed.data.decision === "confirm"
      ? await supabase.rpc("confirm_payment", { payment: payment.id })
      : await supabase.rpc("reject_payment", { payment: payment.id, reason: parsed.data.reason });
  if (error) {
    if (!error.hint) console.error(`${parsed.data.decision}_payment failed`, error.code);
    const mapped = reviewPaymentErrorMessage(error);
    return mapped.field ? { errors: { reason: mapped.message }, reason } : { message: mapped.message, reason };
  }
  if (parsed.data.decision === "confirm" && !parseConfirmPaymentResult(data)) {
    console.error("confirm_payment: unexpected result shape");
  }

  revalidatePath(`/o/${org.slug}/payments`);
  revalidatePath(`/o/${org.slug}/invoices`);
  revalidatePath(`/o/${org.slug}/members`);
  revalidatePath("/invoices");
  redirect(`/o/${org.slug}/payments?reviewed=${payment.id}`);
}
