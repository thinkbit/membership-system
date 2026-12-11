"use server";

import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/lib/auth/session";
import {
  canIssueInvoices,
  issueInvoiceErrorMessage,
  parseIssueInvoice,
  type IssueInvoiceFieldErrors,
  type IssueInvoiceValues,
} from "@/lib/domain/invoices";
import { formatPhp } from "@/lib/domain/money";
import { getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type IssueInvoiceState = {
  ok?: boolean;
  message?: string;
  errors?: IssueInvoiceFieldErrors;
  values?: IssueInvoiceValues;
};

/*
 * Server actions are public POST endpoints and arguments bound with .bind() come back from the
 * browser, so the slug is untrusted and checked here. The org id comes from the slug lookup;
 * every field is validated with zod, and membership.issue_invoice() checks the role, the member
 * and the one-invoice-per-period rule again, then takes the number from the org's counter.
 */
const slugArgSchema = z.string();

function readValues(formData: FormData): IssueInvoiceValues {
  return {
    member_id: formData.get("member_id")?.toString() ?? "",
    amount: formData.get("amount")?.toString() ?? "",
    due_on: formData.get("due_on")?.toString() ?? "",
    period_start: formData.get("period_start")?.toString() ?? "",
    period_end: formData.get("period_end")?.toString() ?? "",
  };
}

/** Issues one open invoice to a member of the org (owners, admins and treasurers). */
export async function issueInvoice(slug: unknown, _prev: IssueInvoiceState, formData: FormData): Promise<IssueInvoiceState> {
  await requireUser();
  const parsedSlug = slugArgSchema.safeParse(slug);
  const org = parsedSlug.success ? await getOrganizationBySlug(parsedSlug.data) : null;
  if (!org || !canIssueInvoices(org.access)) forbidden();

  const values = readValues(formData);
  const parsed = parseIssueInvoice(values);
  if (!parsed.ok) return { ok: false, errors: parsed.errors, values };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_invoice", {
    org: org.id,
    member: parsed.data.member_id,
    amount_centavos: parsed.data.amount,
    due_on: parsed.data.due_on,
    period_start: parsed.data.period_start,
    period_end: parsed.data.period_end,
  });
  if (error) {
    if (!["23505", "42501", "22023", "P0002"].includes(error.code)) console.error("issue_invoice failed", error.code);
    const mapped = issueInvoiceErrorMessage(error);
    return mapped.field
      ? { ok: false, errors: { [mapped.field]: mapped.message }, values }
      : { ok: false, message: mapped.message, values };
  }

  const invoiceNo =
    data && typeof data === "object" && !Array.isArray(data) && typeof data.invoice_no === "string"
      ? data.invoice_no
      : null;
  revalidatePath(`/o/${org.slug}/invoices`);
  revalidatePath("/invoices");
  return {
    ok: true,
    message: `${invoiceNo ? `Invoice ${invoiceNo}` : "The invoice"} for ${formatPhp(parsed.data.amount)} was issued.`,
  };
}
