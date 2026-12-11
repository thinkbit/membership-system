import { buildReceiptPdf, receiptFileName, type ReceiptData } from "./receipt";

/** The receipt PDF as a download response (never cached: it is personal data). */
export function receiptPdfResponse(data: ReceiptData): Response {
  const bytes = buildReceiptPdf(data);
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${receiptFileName(data.receiptNo)}"`,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
