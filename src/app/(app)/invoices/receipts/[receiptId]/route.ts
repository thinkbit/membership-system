import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth/session";
import { getReceiptData } from "@/lib/payments";
import { receiptPdfResponse } from "@/lib/pdf/receipt-response";

/**
 * Receipt PDF for the member who paid (MEM-06-2). Only receipts of the signed-in user's own member
 * rows (members.profile_id = caller); anything else is 404, even for officers, who download from
 * /o/[slug]/receipts/[receiptId] instead.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/invoices/receipts/[receiptId]">) {
  const { receiptId } = await ctx.params;
  const user = await requireUser();
  const data = await getReceiptData(receiptId, { profileId: user.id });
  if (!data) notFound();
  return receiptPdfResponse(data);
}
