import { forbidden, notFound } from "next/navigation";
import type { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth/session";
import { canViewPayments } from "@/lib/domain/payments";
import { getOrganizationBySlug } from "@/lib/orgs";
import { getReceiptData } from "@/lib/payments";
import { receiptPdfResponse } from "@/lib/pdf/receipt-response";

/**
 * Receipt PDF for officers (MEM-06-2): owners, admins and treasurers of the org (and platform
 * admins, read-only). The org comes from the slug lookup, which also enforces officer 2FA; the
 * receipt must belong to that org, so a crafted URL cannot reach another org's receipt.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/o/[slug]/receipts/[receiptId]">) {
  const { slug, receiptId } = await ctx.params;
  await requireUser();
  const org = await getOrganizationBySlug(slug);
  if (!org || !canViewPayments(org.access)) forbidden();

  const data = await getReceiptData(receiptId, { orgId: org.id });
  if (!data) notFound();
  return receiptPdfResponse(data);
}
