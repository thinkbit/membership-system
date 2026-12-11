import { requireUser } from "@/lib/auth/session";
import type { IsoDate } from "@/lib/domain/dashboard";
import { PAYMENT_PROOFS_BUCKET, type InvoiceStatus } from "@/lib/domain/invoices";
import type { MemberStatus } from "@/lib/domain/member-status";
import { isUuid } from "@/lib/domain/member-portal";
import type { MembershipYear } from "@/lib/domain/organization-settings";
import { proofKind } from "@/lib/domain/payments";
import type { LevelPeriod } from "@/lib/domain/renewals";
import type { ReceiptData } from "@/lib/pdf/receipt";
import { createClient } from "@/lib/supabase/server";

/**
 * Payments queue, receipts and paid/waived history (MEM-06-2). RLS is the first line of defence;
 * officer queries also filter on the org, and member queries on the caller's own member rows.
 */

export class PaymentsLoadError extends Error {
  constructor(code?: string) {
    super(`Could not load payments${code ? ` (${code})` : ""}.`);
    this.name = "PaymentsLoadError";
  }
}

/** How long the proof links in the queue stay valid. */
export const PROOF_URL_SECONDS = 600;
export const PAYMENT_QUEUE_LIMIT = 100;
export const REVIEWED_PAYMENTS_LIMIT = 50;

type Method = "gcash" | "bank" | "cash";

export type QueuedPayment = {
  id: string;
  invoiceId: string;
  invoiceNo: string;
  invoiceAmountCentavos: number;
  /** MEM-06-5: confirmed payments on the invoice before this one (centavos). */
  invoicePaidCentavos: number;
  invoiceStatus: InvoiceStatus;
  periodStart: string | null;
  periodEnd: string | null;
  amountCentavos: number;
  method: Method;
  referenceNo: string | null;
  submittedAt: string;
  proof: { kind: "image" | "pdf" | null; url: string | null };
  member: {
    id: string;
    fullName: string;
    memberNo: string | null;
    status: MemberStatus;
    joinedOn: IsoDate | null;
    expiresOn: IsoDate | null;
    levelPeriod: LevelPeriod;
  };
};

export type ReviewedPayment = {
  id: string;
  invoiceNo: string;
  memberId: string;
  memberName: string;
  amountCentavos: number;
  method: Method;
  referenceNo: string | null;
  status: "confirmed" | "rejected";
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectedReason: string | null;
  receipt: { id: string; receiptNo: string } | null;
  /** MEM-06-5: the invoice's status now ("open" after a partial payment). */
  invoiceStatus: InvoiceStatus | null;
};

/** Pending proofs of the org, oldest first, with a short-lived link to each proof file. */
export async function getPaymentQueue(orgId: string): Promise<QueuedPayment[]> {
  const supabase = await createClient();
  const paymentsRes = await supabase
    .from("payments")
    .select("id, invoice_id, amount_centavos, method, reference_no, proof_path, created_at")
    .eq("org_id", orgId)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(PAYMENT_QUEUE_LIMIT);
  if (paymentsRes.error) throw new PaymentsLoadError(paymentsRes.error.code);
  const payments = paymentsRes.data ?? [];
  if (payments.length === 0) return [];

  const invoicesRes = await supabase
    .from("invoices")
    .select("id, member_id, invoice_no, amount_centavos, status, period_start, period_end")
    .eq("org_id", orgId)
    .in(
      "id",
      payments.map((p) => p.invoice_id),
    );
  if (invoicesRes.error) throw new PaymentsLoadError(invoicesRes.error.code);
  const invoices = new Map((invoicesRes.data ?? []).map((i) => [i.id, i]));

  const memberIds = [...new Set((invoicesRes.data ?? []).map((i) => i.member_id))];
  const [membersRes, levelsRes, confirmedRes] = await Promise.all([
    supabase
      .from("members")
      .select("id, full_name, member_no, status, joined_on, expires_on, level_id")
      .eq("org_id", orgId)
      .in("id", memberIds),
    supabase.from("membership_levels").select("id, period").eq("org_id", orgId),
    // MEM-06-5: what is already paid on each invoice, for the balance and the confirm preview.
    supabase
      .from("payments")
      .select("invoice_id, amount_centavos")
      .eq("org_id", orgId)
      .eq("status", "confirmed")
      .in("invoice_id", [...invoices.keys()]),
  ]);
  if (membersRes.error) throw new PaymentsLoadError(membersRes.error.code);
  if (levelsRes.error) throw new PaymentsLoadError(levelsRes.error.code);
  if (confirmedRes.error) throw new PaymentsLoadError(confirmedRes.error.code);
  const paidByInvoice = new Map<string, number>();
  for (const p of confirmedRes.data ?? []) paidByInvoice.set(p.invoice_id, (paidByInvoice.get(p.invoice_id) ?? 0) + p.amount_centavos);
  const members = new Map((membersRes.data ?? []).map((m) => [m.id, m]));
  const levelPeriod = new Map((levelsRes.data ?? []).map((l) => [l.id, l.period]));

  // Signed links for the proofs that belong to this org (path <org_id>/<member_id>/<file>).
  const paths = payments
    .map((p) => p.proof_path)
    .filter((path): path is string => !!path && path.startsWith(`${orgId}/`));
  const urls = new Map<string, string>();
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage.from(PAYMENT_PROOFS_BUCKET).createSignedUrls(paths, PROOF_URL_SECONDS);
    for (const s of signed ?? []) if (s.path && s.signedUrl && !s.error) urls.set(s.path, s.signedUrl);
  }

  return payments.flatMap((p): QueuedPayment[] => {
    const invoice = invoices.get(p.invoice_id);
    const member = invoice ? members.get(invoice.member_id) : undefined;
    if (!invoice || !member) return [];
    return [
      {
        id: p.id,
        invoiceId: invoice.id,
        invoiceNo: invoice.invoice_no,
        invoiceAmountCentavos: invoice.amount_centavos,
        invoicePaidCentavos: paidByInvoice.get(invoice.id) ?? 0,
        invoiceStatus: invoice.status,
        periodStart: invoice.period_start,
        periodEnd: invoice.period_end,
        amountCentavos: p.amount_centavos,
        method: p.method,
        referenceNo: p.reference_no,
        submittedAt: p.created_at,
        proof: {
          kind: proofKind(p.proof_path),
          url: p.proof_path ? (urls.get(p.proof_path) ?? null) : null,
        },
        member: {
          id: member.id,
          fullName: member.full_name,
          memberNo: member.member_no,
          status: member.status,
          joinedOn: member.joined_on,
          expiresOn: member.expires_on,
          levelPeriod: levelPeriod.get(member.level_id) ?? "year",
        },
      },
    ];
  });
}

/** The org's most recently reviewed payments, with who reviewed them and the receipt. */
export async function getReviewedPayments(orgId: string): Promise<ReviewedPayment[]> {
  const supabase = await createClient();
  const paymentsRes = await supabase
    .from("payments")
    .select("id, invoice_id, amount_centavos, method, reference_no, status, confirmed_by, confirmed_at, rejected_reason")
    .eq("org_id", orgId)
    .in("status", ["confirmed", "rejected"])
    .order("confirmed_at", { ascending: false, nullsFirst: false })
    .limit(REVIEWED_PAYMENTS_LIMIT);
  if (paymentsRes.error) throw new PaymentsLoadError(paymentsRes.error.code);
  const payments = paymentsRes.data ?? [];
  if (payments.length === 0) return [];

  const reviewerIds = [...new Set(payments.map((p) => p.confirmed_by).filter((id): id is string => !!id))];
  const [invoicesRes, receiptsRes, reviewersRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, member_id, invoice_no, status")
      .eq("org_id", orgId)
      .in(
        "id",
        payments.map((p) => p.invoice_id),
      ),
    supabase
      .from("receipts")
      .select("id, payment_id, receipt_no")
      .eq("org_id", orgId)
      .in(
        "payment_id",
        payments.map((p) => p.id),
      ),
    reviewerIds.length > 0
      ? supabase.from("profiles").select("id, display_name, email").in("id", reviewerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (invoicesRes.error) throw new PaymentsLoadError(invoicesRes.error.code);
  if (receiptsRes.error) throw new PaymentsLoadError(receiptsRes.error.code);
  const invoices = new Map((invoicesRes.data ?? []).map((i) => [i.id, i]));
  const receipts = new Map((receiptsRes.data ?? []).map((r) => [r.payment_id, r]));
  const reviewers = new Map((reviewersRes.data ?? []).map((r) => [r.id, r.display_name || r.email || null]));

  const memberIds = [...new Set((invoicesRes.data ?? []).map((i) => i.member_id))];
  const membersRes = await supabase.from("members").select("id, full_name").eq("org_id", orgId).in("id", memberIds);
  if (membersRes.error) throw new PaymentsLoadError(membersRes.error.code);
  const members = new Map((membersRes.data ?? []).map((m) => [m.id, m.full_name]));

  return payments.map((p) => {
    const invoice = invoices.get(p.invoice_id);
    const receipt = receipts.get(p.id);
    return {
      id: p.id,
      invoiceNo: invoice?.invoice_no ?? "—",
      memberId: invoice?.member_id ?? "",
      memberName: (invoice && members.get(invoice.member_id)) ?? "—",
      amountCentavos: p.amount_centavos,
      method: p.method,
      referenceNo: p.reference_no,
      status: p.status === "confirmed" ? "confirmed" : "rejected",
      reviewedAt: p.confirmed_at,
      reviewedBy: p.confirmed_by ? (reviewers.get(p.confirmed_by) ?? null) : null,
      rejectedReason: p.rejected_reason,
      receipt: receipt ? { id: receipt.id, receiptNo: receipt.receipt_no } : null,
      invoiceStatus: invoice?.status ?? null,
    };
  });
}

/** The org's membership year setting, for the confirm preview. */
export function membershipYearOf(settings: { membership_year?: string } | null | undefined): MembershipYear {
  return settings?.membership_year === "anniversary" ? "anniversary" : "calendar";
}

// ---------------------------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------------------------

/** Receipt numbers of the given payments (by payment id). */
export async function getReceiptsByPayment(orgId: string, paymentIds: string[]): Promise<Map<string, { id: string; receiptNo: string }>> {
  if (paymentIds.length === 0) return new Map();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("receipts")
    .select("id, payment_id, receipt_no")
    .eq("org_id", orgId)
    .in("payment_id", paymentIds);
  if (error) throw new PaymentsLoadError(error.code);
  return new Map((data ?? []).map((r) => [r.payment_id, { id: r.id, receiptNo: r.receipt_no }]));
}

/**
 * Everything a receipt PDF shows. `scope` limits whose receipt it may be: an officer's org, or
 * the signed-in member's own member rows. Returns null when the receipt is not found in that
 * scope (callers answer 404, so "not yours" and "does not exist" look the same).
 */
export async function getReceiptData(
  receiptId: string,
  scope: { orgId: string } | { profileId: string },
): Promise<ReceiptData | null> {
  if (!isUuid(receiptId)) return null;
  const supabase = await createClient();

  let receiptQuery = supabase.from("receipts").select("id, org_id, payment_id, receipt_no").eq("id", receiptId);
  if ("orgId" in scope) receiptQuery = receiptQuery.eq("org_id", scope.orgId);
  const { data: receipt, error: receiptError } = await receiptQuery.maybeSingle();
  if (receiptError) throw new PaymentsLoadError(receiptError.code);
  if (!receipt) return null;

  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("id, invoice_id, amount_centavos, method, reference_no, status, confirmed_at")
    .eq("org_id", receipt.org_id)
    .eq("id", receipt.payment_id)
    .maybeSingle();
  if (paymentError) throw new PaymentsLoadError(paymentError.code);
  if (!payment || payment.status !== "confirmed" || !payment.confirmed_at) return null;

  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .select("id, member_id, invoice_no, period_start, period_end")
    .eq("org_id", receipt.org_id)
    .eq("id", payment.invoice_id)
    .maybeSingle();
  if (invoiceError) throw new PaymentsLoadError(invoiceError.code);
  if (!invoice) return null;

  let memberQuery = supabase
    .from("members")
    .select("id, full_name, member_no")
    .eq("org_id", receipt.org_id)
    .eq("id", invoice.member_id);
  if ("profileId" in scope) memberQuery = memberQuery.eq("profile_id", scope.profileId);
  const [{ data: member, error: memberError }, { data: org, error: orgError }] = await Promise.all([
    memberQuery.maybeSingle(),
    supabase.from("organizations").select("name").eq("id", receipt.org_id).maybeSingle(),
  ]);
  if (memberError) throw new PaymentsLoadError(memberError.code);
  if (orgError) throw new PaymentsLoadError(orgError.code);
  if (!member || !org) return null;

  return {
    receiptNo: receipt.receipt_no,
    orgName: org.name,
    memberName: member.full_name,
    memberNo: member.member_no,
    invoiceNo: invoice.invoice_no,
    periodStart: invoice.period_start,
    periodEnd: invoice.period_end,
    amountCentavos: payment.amount_centavos,
    method: payment.method,
    referenceNo: payment.reference_no,
    confirmedAt: payment.confirmed_at,
  };
}

// ---------------------------------------------------------------------------------------------
// Member: paid and waived invoices
// ---------------------------------------------------------------------------------------------

export const MY_HISTORY_LIMIT = 50;

export type MySettledInvoice = {
  id: string;
  orgName: string;
  invoiceNo: string;
  amountCentavos: number;
  status: "paid" | "waived";
  periodStart: string | null;
  periodEnd: string | null;
  waivedReason: string | null;
  paidAt: string | null;
  receipt: { id: string; receiptNo: string } | null;
};

/** The signed-in member's paid and waived invoices (newest first) with their receipts. */
export async function getMySettledInvoices(): Promise<MySettledInvoice[]> {
  const user = await requireUser();
  const supabase = await createClient();

  const membersRes = await supabase.from("members").select("id, org_id").eq("profile_id", user.id);
  if (membersRes.error) throw new PaymentsLoadError(membersRes.error.code);
  const members = membersRes.data ?? [];
  if (members.length === 0) return [];
  const mine = new Set(members.map((m) => `${m.org_id}/${m.id}`));

  const [invoicesRes, orgsRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, org_id, member_id, invoice_no, amount_centavos, status, period_start, period_end, waived_reason, created_at")
      .in(
        "member_id",
        members.map((m) => m.id),
      )
      .in("status", ["paid", "waived"])
      .order("created_at", { ascending: false })
      .limit(MY_HISTORY_LIMIT),
    supabase
      .from("organizations")
      .select("id, name")
      .in("id", [...new Set(members.map((m) => m.org_id))]),
  ]);
  if (invoicesRes.error) throw new PaymentsLoadError(invoicesRes.error.code);
  if (orgsRes.error) throw new PaymentsLoadError(orgsRes.error.code);
  const invoices = (invoicesRes.data ?? []).filter((i) => mine.has(`${i.org_id}/${i.member_id}`));
  const orgName = new Map((orgsRes.data ?? []).map((o) => [o.id, o.name]));

  const paidIds = invoices.filter((i) => i.status === "paid").map((i) => i.id);
  const confirmed = new Map<string, { id: string; confirmedAt: string | null }>();
  const receipts = new Map<string, { id: string; receiptNo: string }>();
  if (paidIds.length > 0) {
    const paymentsRes = await supabase
      .from("payments")
      .select("id, invoice_id, confirmed_at")
      .in("invoice_id", paidIds)
      .eq("status", "confirmed");
    if (paymentsRes.error) throw new PaymentsLoadError(paymentsRes.error.code);
    for (const p of paymentsRes.data ?? []) confirmed.set(p.invoice_id, { id: p.id, confirmedAt: p.confirmed_at });
    const paymentIds = (paymentsRes.data ?? []).map((p) => p.id);
    if (paymentIds.length > 0) {
      const receiptsRes = await supabase.from("receipts").select("id, payment_id, receipt_no").in("payment_id", paymentIds);
      if (receiptsRes.error) throw new PaymentsLoadError(receiptsRes.error.code);
      for (const r of receiptsRes.data ?? []) receipts.set(r.payment_id, { id: r.id, receiptNo: r.receipt_no });
    }
  }

  return invoices.map((i) => {
    const payment = confirmed.get(i.id);
    return {
      id: i.id,
      orgName: orgName.get(i.org_id) ?? "Organization",
      invoiceNo: i.invoice_no,
      amountCentavos: i.amount_centavos,
      status: i.status === "waived" ? "waived" : "paid",
      periodStart: i.period_start,
      periodEnd: i.period_end,
      waivedReason: i.waived_reason,
      paidAt: payment?.confirmedAt ?? null,
      receipt: payment ? (receipts.get(payment.id) ?? null) : null,
    };
  });
}
