import { describe, expect, it } from "vitest";

import { CSV_BOM, escapeCsvCell, isBlankCsvRow, parseCsv, toCsv, unescapeCsvCell } from "./csv";

describe("escapeCsvCell", () => {
  it.each(["=SUM(A1:A9)", "+639171234567", "-2+3", "@cmd", "\tlead", "\rlead"])(
    "puts an apostrophe before formula-like text %j",
    (value) => {
      expect(escapeCsvCell(value).replace(/^"/, "")).toMatch(/^'/);
    },
  );

  it("quotes commas, quotes and line breaks and doubles inner quotes", () => {
    expect(escapeCsvCell('Dela Cruz, Juan "JD"')).toBe('"Dela Cruz, Juan ""JD"""');
    expect(escapeCsvCell("line\nbreak")).toBe('"line\nbreak"');
  });

  it("quotes a formula that also has a comma, keeping the apostrophe inside the quotes", () => {
    expect(escapeCsvCell('=HYPERLINK("http://bad.example","x")')).toBe(`"'=HYPERLINK(""http://bad.example"",""x"")"`);
  });

  it("leaves normal text, numbers and blanks alone", () => {
    expect(escapeCsvCell("Juana Sample")).toBe("Juana Sample");
    expect(escapeCsvCell("O'Brien")).toBe("O'Brien");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
  });
});

describe("toCsv / parseCsv", () => {
  it("round-trips tricky values", () => {
    const rows = [
      ["name", "note"],
      ["Niño, Sto.", 'said "hi"'],
      ["multi\nline", ""],
    ];
    const parsed = parseCsv(toCsv(rows));
    expect(parsed).toEqual({ ok: true, rows });
  });

  it("strips a BOM and accepts LF, CRLF and CR line ends", () => {
    expect(parseCsv(`${CSV_BOM}a,b\nc,d\r\ne,f\rg,h`)).toEqual({
      ok: true,
      rows: [
        ["a", "b"],
        ["c", "d"],
        ["e", "f"],
        ["g", "h"],
      ],
    });
  });

  it("keeps blank lines so row numbers match the spreadsheet", () => {
    const parsed = parseCsv("a\n\nb\n");
    expect(parsed).toEqual({ ok: true, rows: [["a"], [""], ["b"]] });
  });

  it("keeps empty trailing cells", () => {
    expect(parseCsv("a,,\n")).toEqual({ ok: true, rows: [["a", "", ""]] });
  });

  it("reports an unclosed quote", () => {
    const parsed = parseCsv('a,"b\nc');
    expect(parsed.ok).toBe(false);
  });

  it("stops reading after maxRows non-blank rows", () => {
    const text = Array.from({ length: 50 }, (_, i) => `row${i}`).join("\n");
    const parsed = parseCsv(text, { maxRows: 5 });
    expect(parsed.ok && parsed.rows.length).toBe(6);
  });
});

describe("isBlankCsvRow / unescapeCsvCell", () => {
  it("treats rows of empty or space cells as blank", () => {
    expect(isBlankCsvRow([""])).toBe(true);
    expect(isBlankCsvRow([" ", ""])).toBe(true);
    expect(isBlankCsvRow(["", "x"])).toBe(false);
  });

  it("removes only the apostrophe the export adds", () => {
    expect(unescapeCsvCell("'=SUM(A1)")).toBe("=SUM(A1)");
    expect(unescapeCsvCell("'+63917")).toBe("+63917");
    expect(unescapeCsvCell("O'Brien")).toBe("O'Brien");
    expect(unescapeCsvCell("'quoted'")).toBe("'quoted'");
  });
});
