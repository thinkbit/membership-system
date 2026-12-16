import { requireUser } from "@/lib/auth/session";
import type { InvoiceStatus, PaymentStatus } from "@/lib/domain/invoices";
import { invoiceBalance } from "@/lib/domain/partial-payments";
import { createClient } from "@/lib/supabase/server";

/**
 * Dues & payments data (MEM-06-1). RLS is the first line of defence; every query also filters on
 * the org (officer screens) or on the caller's own member rows (member screen), because an
 * officer who is also a member can read far more through RLS than the member screen may show.
 */

export class InvoicesLoadError extends Error {
  constructor(code?: string) {
    super(`Could not load invoices${code ? ` (${code})` : ""}.`);
    this.name = "InvoicesLoadError";
  }
}

// ---------------------------------------------------------------------------------------------
// Member: my open invoices
// ---------------------------------------------------------------------------------------------

export type MemberPayment = {
  id: string;
  status: PaymentStatus;
  method: "gcash" | "bank" | "cash";
  reference_no: string | null;
  amount_centavos: number;
  created_at: string;
  /** MEM-06-2: why an officer rejected the proof. */
  rejected_reason: string | null;
  /** MEM-06-5: the receipt of a confirmed (partial) payment. */
  receipt: { id: string; receiptNo: string } | null;
};

export type MyOpenInvoice = {
  id: string;
  invoiceNo: string;
  amountCentavos: number;
  dueOn: string;
  periodStart: string | null;
  periodEnd: string | null;
  /** MEM-06-5: confirmed payments so far and what is left to pay (centavos). */
  paidCentavos: number;
  balanceCentavos: number;
  payments: MemberPayment[];
};

export type MyInvoiceGroup = {
  memberId: string;
  orgName: string;
  memberNo: string | null;
  invoices: MyOpenInvoice[];
};

/**
 * Open invoices of every membership linked to the signed-in user, grouped by org (sorted by name),
 * oldest due first, each with its payments (to show a pending proof). Never other members' rows.
 */
export async function getMyOpenInvoiceGroups(): Promise<MyInvoiceGroup[]> {
  const user = await requireUser();
  const supabase = await createClient();

  const membersRes = await supabase.from("members").select("id, org_id, member_no").eq("profile_id", user.id);
  if (membersRes.error) throw new InvoicesLoadError(membersRes.error.code);
  const members = membersRes.data ?? [];
  if (members.length === 0) return [];

  const memberIds = members.map((m) => m.id);
  const orgIds = [...new Set(members.map((m) => m.org_id))];
  const [orgsRes, invoicesRes] = await Promise.all([
    supabase.from("organizations").select("id, name").in("id", orgIds),
    supabase
      .from("invoices")
      .select("id, org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end")
      .in("member_id", memberIds)
      .eq("status", "open")
      .order("due_on", { ascending: true })
      .order("invoice_no", { ascending: true }),
  ]);
  if (orgsRes.error) throw new InvoicesLoadError(orgsRes.error.code);
  if (invoicesRes.error) throw new InvoicesLoadError(invoicesRes.error.code);

  // A member id is unique, but check the org too so a row can never land in the wrong group.
  const mine = new Set(members.map((m) => `${m.org_id}/${m.id}`));
  const invoices = (invoicesRes.data ?? []).filter((i) => mine.has(`${i.org_id}/${i.member_id}`));

  let payments: (Omit<MemberPayment, "receipt"> & { invoice_id: string })[] = [];
  const receiptByPayment = new Map<string, { id: string; receiptNo: string }>();
  if (invoices.length > 0) {
    const paymentsRes = await supabase
      .from("payments")
      .select("id, invoice_id, status, method, reference_no, amount_centavos, created_at, rejected_reason")
      .in(
        "invoice_id",
        invoices.map((i) => i.id),
      )
      .order("created_at", { ascending: false });
    if (paymentsRes.error) throw new InvoicesLoadError(paymentsRes.error.code);
    payments = paymentsRes.data ?? [];
    // MEM-06-5: receipts of partial payments already confirmed on these open invoices.
    const confirmedIds = payments.filter((p) => p.status === "confirmed").map((p) => p.id);
    if (confirmedIds.length > 0) {
      const receiptsRes = await supabase.from("receipts").select("id, payment_id, receipt_no").in("payment_id", confirmedIds);
      if (receiptsRes.error) throw new InvoicesLoadError(receiptsRes.error.code);
      for (const r of receiptsRes.data ?? []) receiptByPayment.set(r.payment_id, { id: r.id, receiptNo: r.receipt_no });
    }
  }

  const orgName = new Map((orgsRes.data ?? []).map((o) => [o.id, o.name]));
  return members
    .map(
      (m): MyInvoiceGroup => ({
        memberId: m.id,
        orgName: orgName.get(m.org_id) ?? "Organization",
        memberNo: m.member_no,
        invoices: invoices
          .filter((i) => i.member_id === m.id)
          .map((i) => {
            const own = payments.filter((p) => p.invoice_id === i.id);
            const balance = invoiceBalance(
              i.amount_centavos,
              own.map((p) => ({ status: p.status, amountCentavos: p.amount_centavos })),
            );
            return {
              id: i.id,
              invoiceNo: i.invoice_no,
              amountCentavos: i.amount_centavos,
              dueOn: i.due_on,
              periodStart: i.period_start,
              periodEnd: i.period_end,
              paidCentavos: balance.paidCentavos,
              balanceCentavos: balance.balanceCentavos,
              payments: own.map((p) => ({
                id: p.id,
                status: p.status,
                method: p.method,
                reference_no: p.reference_no,
                amount_centavos: p.amount_centavos,
                created_at: p.created_at,
                rejected_reason: p.rejected_reason,
                receipt: receiptByPayment.get(p.id) ?? null,
              })),
            };
          }),
      }),
    )
    .sort((a, b) => a.orgName.localeCompare(b.orgName));
}

// ---------------------------------------------------------------------------------------------
// Officers: the org's invoices and the members they can bill
// ---------------------------------------------------------------------------------------------

export const ORG_INVOICES_LIMIT = 100;
export const BILLABLE_MEMBERS_LIMIT = 1000;

export type OrgInvoiceRow = {
  id: string;
  invoiceNo: string;
  memberId: string;
  memberName: string;
  memberNo: string | null;
  amountCentavos: number;
  dueOn: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: InvoiceStatus;
  pendingPayments: number;
  createdAt: string;
  /** MEM-06-2: why the invoice was waived (status waived only). */
  waivedReason: string | null;
  /** MEM-06-5: confirmed payments so far and what is left to pay (centavos). */
  paidCentavos: number;
  balanceCentavos: number;
  /** MEM-06-2 / MEM-06-5: the receipts of the confirmed payments, oldest first. */
  receipts: { id: string; receiptNo: string }[];
};

export type BillableMember = {
  id: string;
  fullName: string;
  memberNo: string | null;
  duesCentavos: number | null;
};

/** The org's newest invoices (up to ORG_INVOICES_LIMIT) with member names and pending proofs. */
export async function getOrgInvoices(orgId: string): Promise<OrgInvoiceRow[]> {
  const supabase = await createClient();
  const invoicesRes = await supabase
    .from("invoices")
    .select("id, invoice_no, member_id, amount_centavos, due_on, period_start, period_end, status, waived_reason, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .order("invoice_no", { ascending: false })
    .limit(ORG_INVOICES_LIMIT);
  if (invoicesRes.error) throw new InvoicesLoadError(invoicesRes.error.code);
  const invoices = invoicesRes.data ?? [];
  if (invoices.length === 0) return [];

  const memberIds = [...new Set(invoices.map((i) => i.member_id))];
  const [membersRes, paymentsRes] = await Promise.all([
    supabase.from("members").select("id, full_name, member_no").eq("org_id", orgId).in("id", memberIds),
    supabase
      .from("payments")
      .select("id, invoice_id, status, amount_centavos, confirmed_at")
      .eq("org_id", orgId)
      .in("status", ["pending", "confirmed"])
      .order("confirmed_at", { ascending: true, nullsFirst: false })
      .in(
        "invoice_id",
        invoices.map((i) => i.id),
      ),
  ]);
  if (membersRes.error) throw new InvoicesLoadError(membersRes.error.code);
  if (paymentsRes.error) throw new InvoicesLoadError(paymentsRes.error.code);

  const memberById = new Map((membersRes.data ?? []).map((m) => [m.id, m]));
  const pending = new Map<string, number>();
  const confirmedPayments = new Map<string, { id: string; amountCentavos: number }[]>();
  for (const p of paymentsRes.data ?? []) {
    if (p.status === "pending") pending.set(p.invoice_id, (pending.get(p.invoice_id) ?? 0) + 1);
    else confirmedPayments.set(p.invoice_id, [...(confirmedPayments.get(p.invoice_id) ?? []), { id: p.id, amountCentavos: p.amount_centavos }]);
  }
  const confirmedIds = [...confirmedPayments.values()].flat().map((p) => p.id);
  const receiptByPayment = new Map<string, { id: string; receiptNo: string }>();
  if (confirmedIds.length > 0) {
    const receiptsRes = await supabase
      .from("receipts")
      .select("id, payment_id, receipt_no")
      .eq("org_id", orgId)
      .in("payment_id", confirmedIds);
    if (receiptsRes.error) throw new InvoicesLoadError(receiptsRes.error.code);
    for (const r of receiptsRes.data ?? []) receiptByPayment.set(r.payment_id, { id: r.id, receiptNo: r.receipt_no });
  }

  return invoices.map((i) => {
    const confirmed = confirmedPayments.get(i.id) ?? [];
    const balance = invoiceBalance(
      i.amount_centavos,
      confirmed.map((p) => ({ status: "confirmed", amountCentavos: p.amountCentavos })),
    );
    return {
      id: i.id,
      invoiceNo: i.invoice_no,
      memberId: i.member_id,
      memberName: memberById.get(i.member_id)?.full_name ?? "—",
      memberNo: memberById.get(i.member_id)?.member_no ?? null,
      amountCentavos: i.amount_centavos,
      dueOn: i.due_on,
      periodStart: i.period_start,
      periodEnd: i.period_end,
      status: i.status,
      pendingPayments: pending.get(i.id) ?? 0,
      createdAt: i.created_at,
      waivedReason: i.status === "waived" ? i.waived_reason : null,
      paidCentavos: balance.paidCentavos,
      balanceCentavos: i.status === "open" ? balance.balanceCentavos : 0,
      receipts: confirmed.flatMap((p) => {
        const receipt = receiptByPayment.get(p.id);
        return receipt ? [receipt] : [];
      }),
    };
  });
}

/** Members who can be invoiced (not applicants, rejected or archived), by name, with their level's dues. */
export async function getBillableMembers(orgId: string): Promise<BillableMember[]> {
  const supabase = await createClient();
  const [membersRes, levelsRes] = await Promise.all([
    supabase
      .from("members")
      .select("id, full_name, member_no, level_id")
      .eq("org_id", orgId)
      .in("status", ["pending_payment", "active", "grace", "lapsed", "suspended"])
      .order("full_name")
      .limit(BILLABLE_MEMBERS_LIMIT),
    supabase.from("membership_levels").select("id, dues_centavos").eq("org_id", orgId),
  ]);
  if (membersRes.error) throw new InvoicesLoadError(membersRes.error.code);
  if (levelsRes.error) throw new InvoicesLoadError(levelsRes.error.code);
  const dues = new Map((levelsRes.data ?? []).map((l) => [l.id, l.dues_centavos]));
  return (membersRes.data ?? []).map((m) => ({
    id: m.id,
    fullName: m.full_name,
    memberNo: m.member_no,
    duesCentavos: dues.get(m.level_id) ?? null,
  }));
}
