import { describe, expect, it } from "vitest";

import {
  csvCell,
  csvPesos,
  defaultReportPeriod,
  describeTotals,
  parseReportPeriod,
  paymentsReportAmounts,
  paymentsReportCsv,
  paymentsReportFileName,
  paymentsReportRows,
  paymentsReportTotals,
  type ReportInvoice,
} from "./payments-report";

/* MEM-06-5: the payments report totals and its CSV export (same rows, same totals). */

function invoice(over: Partial<ReportInvoice> & Pick<ReportInvoice, "invoiceNo" | "status" | "amountCentavos" | "paidCentavos">): ReportInvoice {
  return {
    invoiceId: `id-${over.invoiceNo}`,
    memberName: "Ana Sample",
    memberNo: "SAA-00001",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    dueOn: "2026-01-15",
    ...over,
  };
}

const INVOICES: ReportInvoice[] = [
  invoice({ invoiceNo: "INV-00001", status: "paid", amountCentavos: 125050, paidCentavos: 125050 }),
  invoice({ invoiceNo: "INV-00002", status: "open", amountCentavos: 100000, paidCentavos: 30000, memberName: "Ben Example" }),
  invoice({ invoiceNo: "INV-00003", status: "open", amountCentavos: 50000, paidCentavos: 0, memberNo: null }),
  invoice({ invoiceNo: "INV-00004", status: "waived", amountCentavos: 40000, paidCentavos: 15000 }),
  invoice({ invoiceNo: "INV-00005", status: "waived", amountCentavos: 50000, paidCentavos: 0 }),
  invoice({ invoiceNo: "INV-00006", status: "void", amountCentavos: 99999, paidCentavos: 0 }),
];

describe("paymentsReportAmounts", () => {
  it("paid: the whole amount is collected", () => {
    expect(paymentsReportAmounts({ status: "paid", amountCentavos: 125050, paidCentavos: 125050 })).toEqual({
      collectedCentavos: 125050,
      outstandingCentavos: 0,
      waivedCentavos: 0,
    });
  });

  it("open: what was paid is collected, the rest is outstanding", () => {
    expect(paymentsReportAmounts({ status: "open", amountCentavos: 100000, paidCentavos: 30000 })).toEqual({
      collectedCentavos: 30000,
      outstandingCentavos: 70000,
      waivedCentavos: 0,
    });
  });

  it("waived: what was paid before the waiver is collected, the rest is waived", () => {
    expect(paymentsReportAmounts({ status: "waived", amountCentavos: 40000, paidCentavos: 15000 })).toEqual({
      collectedCentavos: 15000,
      outstandingCentavos: 0,
      waivedCentavos: 25000,
    });
  });

  it("void: nothing counts", () => {
    expect(paymentsReportAmounts({ status: "void", amountCentavos: 99999, paidCentavos: 0 })).toEqual({
      collectedCentavos: 0,
      outstandingCentavos: 0,
      waivedCentavos: 0,
    });
  });

  it("the three parts add up to the invoice amount for every counted invoice", () => {
    for (const row of paymentsReportRows(INVOICES).filter((r) => r.status !== "void")) {
      expect(row.collectedCentavos + row.outstandingCentavos + row.waivedCentavos).toBe(row.amountCentavos);
    }
  });
});

describe("paymentsReportTotals", () => {
  const rows = paymentsReportRows(INVOICES);
  const totals = paymentsReportTotals(rows);

  it("adds up collected, outstanding and waived in centavos", () => {
    expect(totals).toEqual({
      collectedCentavos: 125050 + 30000 + 15000,
      outstandingCentavos: 70000 + 50000,
      waivedCentavos: 25000 + 50000,
      invoicedCentavos: 125050 + 100000 + 50000 + 40000 + 50000,
      invoiceCount: 6,
      cancelledCount: 1,
    });
    expect(totals.collectedCentavos + totals.outstandingCentavos + totals.waivedCentavos).toBe(totals.invoicedCentavos);
  });

  it("is all zero for an empty period", () => {
    expect(paymentsReportTotals([])).toEqual({
      collectedCentavos: 0,
      outstandingCentavos: 0,
      waivedCentavos: 0,
      invoicedCentavos: 0,
      invoiceCount: 0,
      cancelledCount: 0,
    });
  });

  it("describes the totals in ₱", () => {
    expect(describeTotals(totals)).toBe("₱1,700.50 collected, ₱1,200.00 outstanding, ₱750.00 waived");
  });
});

describe("paymentsReportCsv", () => {
  const rows = paymentsReportRows(INVOICES);
  const totals = paymentsReportTotals(rows);
  const csv = paymentsReportCsv(rows, totals);
  const lines = csv.replace(/^﻿/, "").trimEnd().split("\r\n");

  it("has a header, one row per invoice and a total row", () => {
    expect(csv.startsWith("﻿")).toBe(true);
    expect(lines).toHaveLength(1 + INVOICES.length + 1);
    expect(lines[0]).toBe(
      "Invoice,Member,Member no.,Period start,Period end,Due date,Status,Invoice amount (PHP),Collected (PHP),Outstanding (PHP),Waived (PHP)",
    );
    expect(lines[1]).toBe("INV-00001,Ana Sample,SAA-00001,2026-01-01,2026-12-31,2026-01-15,Paid,1250.50,1250.50,0.00,0.00");
    expect(lines[2]).toBe("INV-00002,Ben Example,SAA-00001,2026-01-01,2026-12-31,2026-01-15,Unpaid,1000.00,300.00,700.00,0.00");
    expect(lines[6]).toContain("Cancelled,999.99,0.00,0.00,0.00");
    expect(lines.at(-1)).toBe("Total,6 invoices,,,,,,3650.50,1700.50,1200.00,750.00");
  });

  it("the invoice rows add up to the same totals as the screen", () => {
    const sum = (col: number) =>
      Math.round(lines.slice(1, -1).reduce((acc, line) => acc + Number(line.split(",")[col]) * 100, 0));
    expect(sum(8)).toBe(totals.collectedCentavos);
    expect(sum(9)).toBe(totals.outstandingCentavos);
    expect(sum(10)).toBe(totals.waivedCentavos);
  });

  it("quotes commas and quotes, and defuses spreadsheet formulas", () => {
    expect(csvCell('Dela Cruz, "Ana"')).toBe('"Dela Cruz, ""Ana"""');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+639171234567")).toBe("'+639171234567");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("Peña")).toBe("Peña");
    expect(csvCell(null)).toBe("");
    const evil = paymentsReportCsv(paymentsReportRows([invoice({ invoiceNo: "INV-9", status: "open", amountCentavos: 1, paidCentavos: 0, memberName: "-2+3" })]));
    expect(evil).toContain(",'-2+3,");
  });

  it("writes pesos with 2 decimals and no grouping", () => {
    expect(csvPesos(123450)).toBe("1234.50");
    expect(csvPesos(5)).toBe("0.05");
    expect(csvPesos(0)).toBe("0.00");
    expect(csvPesos(100000000)).toBe("1000000.00");
  });

  it("names the file after the org and period", () => {
    expect(paymentsReportFileName("sampaguita-alumni", { from: "2026-01-01", to: "2026-12-31" })).toBe(
      "payments-report-sampaguita-alumni-2026-01-01-to-2026-12-31.csv",
    );
    expect(paymentsReportFileName('x"; evil', { from: "2026-01-01", to: "2026-01-31" })).toBe(
      "payments-report-xevil-2026-01-01-to-2026-01-31.csv",
    );
  });
});

describe("report period", () => {
  it("defaults to this calendar year", () => {
    expect(defaultReportPeriod("2026-12-11")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(parseReportPeriod({}, "2026-12-11")).toEqual({
      period: { from: "2026-01-01", to: "2026-12-31" },
      values: { from: "2026-01-01", to: "2026-12-31" },
      errors: {},
    });
  });

  it("reads a chosen period", () => {
    expect(parseReportPeriod({ from: "2026-03-01", to: "2026-03-31" }, "2026-12-11").period).toEqual({
      from: "2026-03-01",
      to: "2026-03-31",
    });
    expect(parseReportPeriod({ from: ["2026-03-01", "x"], to: "2026-03-01" }, "2026-12-11").period).toEqual({
      from: "2026-03-01",
      to: "2026-03-01",
    });
  });

  it("refuses bad dates, an end before the start and more than 5 years", () => {
    expect(parseReportPeriod({ from: "2026-13-01", to: "2026-12-31" }, "2026-12-11").errors.from).toBe("Enter a valid date.");
    const backwards = parseReportPeriod({ from: "2026-12-31", to: "2026-01-01" }, "2026-12-11");
    expect(backwards.errors.to).toBe("The end date cannot be before the start date.");
    expect(backwards.period).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(backwards.values).toEqual({ from: "2026-12-31", to: "2026-01-01" });
    expect(parseReportPeriod({ from: "2020-01-01", to: "2026-01-01" }, "2026-12-11").errors.to).toBe(
      "Choose a period of at most 5 years.",
    );
    expect(parseReportPeriod({ from: "2021-01-01", to: "2025-12-31" }, "2026-12-11").errors).toEqual({});
  });
});
