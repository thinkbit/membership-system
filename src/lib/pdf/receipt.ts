import { formatPhp } from "@/lib/domain/money";

import { A4, SimplePdf, textWidth } from "./simple-pdf";

/** Everything printed on a payment receipt (MEM-06-2). Money is centavos; dates ISO. */
export type ReceiptData = {
  receiptNo: string;
  orgName: string;
  memberName: string;
  memberNo: string | null;
  invoiceNo: string;
  periodStart: string | null;
  periodEnd: string | null;
  amountCentavos: number;
  method: "gcash" | "bank" | "cash";
  referenceNo: string | null;
  /** When the payment was confirmed (timestamptz). */
  confirmedAt: string;
};

const METHOD_LABELS = { gcash: "GCash", bank: "Bank transfer", cash: "Cash" } as const;

/** "15 Jan 2027" (a calendar date, no time zone shift). */
function formatDate(value: string | null): string {
  if (!value) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return "—";
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

/** "15 Jan 2027, 3:04 PM" in Asia/Manila. */
function formatManilaDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  }).format(date);
}

export function formatReceiptPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return "—";
  if (!end) return `From ${formatDate(start)}`;
  return `${formatDate(start)} – ${formatDate(end)}`;
}

/** Download name: receipt-OR-00021.pdf (only safe characters). */
export function receiptFileName(receiptNo: string): string {
  const safe = receiptNo.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "receipt";
  return `receipt-${safe}.pdf`;
}

/** Cuts text to fit maxWidth points, adding "…". */
function fit(text: string, size: number, maxWidth: number, bold = false): string {
  const font = bold ? "bold" : "regular";
  if (textWidth(text, size, font) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, font) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** The receipt as a one-page A4 PDF, amount shown in ₱. */
export function buildReceiptPdf(data: ReceiptData): Uint8Array {
  const pdf = new SimplePdf(`Receipt ${data.receiptNo}`);
  const left = 56;
  const right = A4.width - 56;
  const width = right - left;
  let y = A4.height - 72;

  pdf.text(left, y, fit(data.orgName, 18, width, true), { size: 18, font: "bold" });
  y -= 24;
  pdf.text(left, y, "PAYMENT RECEIPT", { size: 11, font: "bold", gray: 0.35 });
  pdf.textRight(right, y, `No. ${data.receiptNo}`, { size: 11, font: "bold" });
  y -= 14;
  pdf.line(left, y, right, y, { width: 1 });

  y -= 28;
  const rows: [string, string][] = [
    ["Date", formatManilaDateTime(data.confirmedAt)],
    ["Received from", data.memberNo ? `${data.memberName} (${data.memberNo})` : data.memberName],
    ["For", `Membership dues, invoice ${data.invoiceNo}`],
    ["Period", formatReceiptPeriod(data.periodStart, data.periodEnd)],
    ["Payment method", METHOD_LABELS[data.method]],
  ];
  if (data.referenceNo) rows.push(["Reference no.", data.referenceNo]);
  for (const [label, value] of rows) {
    pdf.text(left, y, label, { size: 10, gray: 0.4 });
    pdf.text(left + 130, y, fit(value, 11, width - 130), { size: 11 });
    y -= 22;
  }

  y -= 28;
  pdf.rect(left, y - 22, width, 50, 0.94);
  pdf.text(left + 14, y, "Amount received", { size: 11, gray: 0.3 });
  pdf.textRight(right - 14, y - 6, formatPhp(data.amountCentavos), { size: 22, font: "bold" });
  y -= 64;

  pdf.text(left, y, "Thank you for your payment.", { size: 10 });
  y -= 16;
  pdf.text(
    left,
    y,
    fit("This receipt acknowledges payment of membership dues. It is not a BIR-registered official receipt.", 8, width),
    { size: 8, gray: 0.45 },
  );

  return pdf.toBytes();
}
