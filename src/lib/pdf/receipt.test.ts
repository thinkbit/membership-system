import { describe, expect, it } from "vitest";

import { buildReceiptPdf, formatReceiptPeriod, receiptFileName, type ReceiptData } from "./receipt";
import { SimplePdf, textWidth, winAnsiByte } from "./simple-pdf";

const sample: ReceiptData = {
  receiptNo: "OR-00021",
  orgName: "Sample Alumni Association",
  memberName: "Niño Dela Cruz (Sample)",
  memberNo: "SAA-00001",
  invoiceNo: "INV-00012",
  periodStart: "2027-01-01",
  periodEnd: "2027-12-31",
  amountCentavos: 125050,
  method: "gcash",
  referenceNo: "1234567890123",
  confirmedAt: "2026-12-11T07:04:00Z",
};

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

describe("buildReceiptPdf", () => {
  const text = latin1(buildReceiptPdf(sample));

  it("is a PDF 1.4 file that ends with %%EOF", () => {
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("has a cross-reference table whose offsets point at each object", () => {
    const startxref = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
    const entries = text
      .slice(startxref)
      .split("\n")
      .filter((line) => / 00000 n $/.test(line))
      .map((line) => Number(line.slice(0, 10)));
    expect(entries).toHaveLength(7);
    entries.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it("declares the content stream length correctly", () => {
    const match = /<< \/Length (\d+) >>\nstream\n/.exec(text);
    expect(match).not.toBeNull();
    const start = (match?.index ?? 0) + (match?.[0].length ?? 0);
    const length = Number(match?.[1]);
    expect(text.slice(start + length, start + length + "\nendstream".length)).toBe("\nendstream");
  });

  it("shows the receipt number, invoice, reference and the amount in pesos", () => {
    expect(text).toContain("(No. OR-00021)");
    expect(text).toContain("(Membership dues, invoice INV-00012)");
    expect(text).toContain("(1234567890123)");
    // ₱1,250.50 = a "P" plus two bars, then the digits.
    expect(text).toContain("(P) Tj");
    expect(text).toContain("(1,250.50) Tj");
    const bars = text.match(/ w [\d.]+ [\d.]+ m [\d.]+ [\d.]+ l S/g) ?? [];
    expect(bars.length).toBeGreaterThanOrEqual(3); // the header rule + the two bars of the peso sign
  });

  it("writes Filipino names in WinAnsi (ñ as octal) and escapes parentheses", () => {
    expect(text).toContain("Ni\\361o Dela Cruz \\(Sample\\) \\(SAA-00001\\)");
  });

  it("states that it is not a BIR official receipt", () => {
    expect(text).toContain("not a BIR-registered official receipt");
  });

  it("prints the confirmation time in Manila", () => {
    // 07:04 UTC = 3:04 PM in Asia/Manila.
    expect(text).toMatch(/(11 Dec 2026|Dec 11, 2026),? 3:04 (PM|pm)/);
  });

  it("omits the reference row for cash", () => {
    const cash = latin1(buildReceiptPdf({ ...sample, method: "cash", referenceNo: null }));
    expect(cash).toContain("(Cash)");
    expect(cash).not.toContain("(Reference no.)");
  });
});

describe("helpers", () => {
  it("receipt file names keep only safe characters", () => {
    expect(receiptFileName("OR-00021")).toBe("receipt-OR-00021.pdf");
    expect(receiptFileName('OR"; rm -rf /')).toBe("receipt-ORrm-rf.pdf");
    expect(receiptFileName("")).toBe("receipt-receipt.pdf");
  });

  it("formats the period", () => {
    // en-PH prints "1 Jan 2027" or "Jan 1, 2027" depending on the ICU version.
    expect(formatReceiptPeriod("2027-01-01", "2027-12-31")).toMatch(/^(1 Jan 2027|Jan 1, 2027) – (31 Dec 2027|Dec 31, 2027)$/);
    expect(formatReceiptPeriod("2027-01-01", null)).toMatch(/^From (1 Jan 2027|Jan 1, 2027)$/);
    expect(formatReceiptPeriod(null, null)).toBe("—");
  });

  it("maps characters to WinAnsi bytes", () => {
    expect(winAnsiByte("A")).toBe(0x41);
    expect(winAnsiByte("ñ")).toBe(0xf1);
    expect(winAnsiByte("–")).toBe(0x96);
    expect(winAnsiByte("中")).toBe(0x3f);
  });

  it("measures Helvetica text", () => {
    expect(textWidth("0", 10)).toBeCloseTo(5.56);
    expect(textWidth("₱", 10)).toBeCloseTo(textWidth("P", 10));
    expect(textWidth("W", 10, "bold")).toBeCloseTo(9.44);
  });

  it("replaces line breaks so text cannot break out of the stream", () => {
    const pdf = new SimplePdf("t").text(0, 0, "a\nb) Tj ET");
    expect(pdf.contentStream()).toContain("(a b\\) Tj ET) Tj");
  });
});
