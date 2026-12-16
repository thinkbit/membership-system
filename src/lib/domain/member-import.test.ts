import { describe, expect, it } from "vitest";

import {
  buildImportReport,
  checkImportFile,
  emailKey,
  formatImportIssue,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_CSV,
  isIsoDate,
  normalizeHeader,
  parseImportDbResults,
  parseStatusCell,
  prepareMemberImport,
  type ImportLevel,
} from "./member-import";

const REGULAR = "c0000000-0000-4000-8000-000000000011";
const GOLD = "c0000000-0000-4000-8000-000000000012";
const OLD = "c0000000-0000-4000-8000-000000000013";
const LEVELS: ImportLevel[] = [
  { id: REGULAR, name: "Regular", active: true },
  { id: GOLD, name: "Gold", active: true },
  { id: OLD, name: "Founders", active: false },
];
const HEADER = "full_name,email,level,batch,status,joined_on,expires_on";

function prepare(lines: string[], existing: string[] = []) {
  return prepareMemberImport([HEADER, ...lines].join("\n"), LEVELS, new Set(existing.map(emailKey)));
}

function messages(result: ReturnType<typeof prepare>) {
  if (!result.ok) throw new Error(result.error);
  return result.issues.map(formatImportIssue);
}

describe("prepareMemberImport: row checks", () => {
  it("accepts a valid row and maps it for the database", () => {
    const result = prepare(["Juana Sample,juana@example.com,regular,2010,Grace period,2026-01-15,2026-12-31"]);
    expect(result).toEqual({
      ok: true,
      totalRows: 1,
      issues: [],
      ignoredColumns: [],
      candidates: [
        {
          row: 2,
          full_name: "Juana Sample",
          email: "juana@example.com",
          level_id: REGULAR,
          batch: "2010",
          status: "grace",
          joined_on: "2026-01-15",
          expires_on: "2026-12-31",
        },
      ],
    });
  });

  it("defaults the status to active and leaves blanks as null", () => {
    const result = prepare(["Pedro Sample,pedro@example.com,Gold,,,,"]);
    expect(result.ok && result.candidates[0]).toMatchObject({ status: "active", batch: null, joined_on: null, expires_on: null });
  });

  it("reports missing values row by row, with spreadsheet row numbers", () => {
    const result = prepare([
      "Ana Sample,ana@example.com,Regular,,,,",
      "Ben Sample,ben@example.com,Regular,,,,",
      "Cora Sample,,Regular,,,,",
      ",dan@example.com,,,,,",
    ]);
    expect(messages(result)).toEqual(["Row 4: The email is missing.", "Row 5: The name is missing.", "Row 5: The level is missing."]);
    expect(result.ok && result.candidates.map((c) => c.row)).toEqual([2, 3]);
  });

  it("refuses bad emails, unknown or archived levels, bad statuses and bad dates", () => {
    const result = prepare([
      "A Sample,not-an-email,Regular,,,,",
      "B Sample,b@example.com,Platinum,,,,",
      "C Sample,c@example.com,Founders,,,,",
      "D Sample,d@example.com,Regular,,Applied,,",
      "E Sample,e@example.com,Regular,,Sleeping,,",
      "F Sample,f@example.com,Regular,,,15/01/2026,",
      "G Sample,g@example.com,Regular,,,2026-02-30,",
      "H Sample,h@example.com,Regular,,,2026-05-01,2026-01-01",
    ]);
    expect(messages(result)).toEqual([
      'Row 2: The email "not-an-email" is not a valid email address.',
      'Row 3: The level "Platinum" does not exist in this organization. Use one of: Regular, Gold.',
      'Row 4: The level "Founders" is archived. Use an active level.',
      'Row 5: The status "Applied" cannot be imported. Use one of: Active, Grace period, Lapsed, Suspended, Archived.',
      'Row 6: The status "Sleeping" is not a status you can import. Use one of: Active, Grace period, Lapsed, Suspended, Archived.',
      'Row 7: The joined date "15/01/2026" is not a valid date. Write it as YYYY-MM-DD, like 2026-01-31.',
      'Row 8: The joined date "2026-02-30" is not a valid date. Write it as YYYY-MM-DD, like 2026-01-31.',
      "Row 9: The expiry date is before the joined date.",
    ]);
    expect(result.ok && result.candidates).toEqual([]);
  });

  it("refuses values that are too long", () => {
    const result = prepare([`${"x".repeat(201)},long@example.com,Regular,${"9".repeat(51)},,,`]);
    expect(messages(result)).toEqual([
      "Row 2: The name is longer than 200 characters.",
      "Row 2: The batch is longer than 50 characters.",
    ]);
  });

  it("skips blank lines but keeps counting rows", () => {
    const result = prepare(["Ana Sample,ana@example.com,Regular,,,,", "", ",,,,,,", "Cora Sample,,Regular,,,,"]);
    expect(messages(result)).toEqual(["Row 5: The email is missing."]);
    expect(result.ok && result.totalRows).toBe(2);
  });
});

describe("prepareMemberImport: duplicates", () => {
  it("flags an email that is already in the org (any case) and does not import it", () => {
    const result = prepare(["Ana Sample,ANA@Example.com,Regular,,,,", "Ben Sample,ben@example.com,Regular,,,,"], ["ana@example.com"]);
    expect(messages(result)).toEqual(["Row 2: A member of this organization already uses this email."]);
    expect(result.ok && result.candidates.map((c) => c.email)).toEqual(["ben@example.com"]);
    expect(result.ok && result.issues[0].kind).toBe("duplicate");
  });

  it("flags every row of an email that appears more than once in the file", () => {
    const result = prepare([
      "Ana Sample,ana@example.com,Regular,,,,",
      "Ben Sample,ben@example.com,Regular,,,,",
      "Ana Again,Ana@example.com ,Gold,,,,",
      "Ana Third,ana@example.com,Gold,,,,",
    ]);
    expect(messages(result)).toEqual([
      "Row 2: The same email is also on rows 4 and 5, so none of these rows were imported.",
      "Row 4: The same email is also on rows 2 and 5, so none of these rows were imported.",
      "Row 5: The same email is also on rows 2 and 4, so none of these rows were imported.",
    ]);
    expect(result.ok && result.candidates.map((c) => c.row)).toEqual([3]);
  });

  it("still flags an in-file duplicate when the other row has errors", () => {
    const result = prepare(["Ana Sample,ana@example.com,Regular,,,,", "Ana Again,ana@example.com,Platinum,,,,"]);
    expect(messages(result)).toEqual([
      "Row 2: The same email is also on row 3, so neither row was imported.",
      'Row 3: The level "Platinum" does not exist in this organization. Use one of: Regular, Gold.',
      "Row 3: The same email is also on row 2, so neither row was imported.",
    ]);
    expect(result.ok && result.candidates).toEqual([]);
  });
});

describe("prepareMemberImport: file checks", () => {
  it("accepts the exported headers and ignores the member number", () => {
    const text = "Member no.,Name,Email,Level,Status,Batch,Joined,Expires,Phone\nSAA-00001,'=Juana,juana@example.com,Gold,Lapsed,2001,2020-01-01,2021-01-01,0917";
    const result = prepareMemberImport(text, LEVELS, new Set());
    expect(result.ok && result.ignoredColumns).toEqual(["Phone"]);
    // The export's formula guard is undone on import.
    expect(result.ok && result.candidates[0]).toMatchObject({ full_name: "=Juana", status: "lapsed", level_id: GOLD });
  });

  it("accepts the template", () => {
    const result = prepareMemberImport(IMPORT_TEMPLATE_CSV, LEVELS, new Set());
    expect(result.ok && result.candidates).toHaveLength(1);
  });

  it("needs the required columns", () => {
    const result = prepareMemberImport("name,batch\nAna,2010", LEVELS, new Set());
    expect(result).toEqual({ ok: false, error: expect.stringContaining("email, level") });
  });

  it("refuses an empty file and a header without rows", () => {
    expect(prepareMemberImport("", LEVELS, new Set()).ok).toBe(false);
    expect(prepareMemberImport(`${HEADER}\n\n`, LEVELS, new Set())).toEqual({ ok: false, error: "The file has a header row but no members." });
  });

  it(`refuses more than ${IMPORT_MAX_ROWS} rows`, () => {
    const lines = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `M ${i},m${i}@example.com,Regular,,,,`);
    const result = prepare(lines);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("more than 1,000 members") });
    expect(prepare(lines.slice(0, IMPORT_MAX_ROWS)).ok).toBe(true);
  });

  it("refuses broken quotes", () => {
    expect(prepare(['"Ana,ana@example.com,Regular,,,,']).ok).toBe(false);
  });
});

describe("helpers", () => {
  it("normalizes headers", () => {
    expect(normalizeHeader(" Member no. ")).toBe("member_no");
    expect(normalizeHeader("E-mail Address")).toBe("e_mail_address");
  });

  it("parses statuses by value or label", () => {
    expect(parseStatusCell("Grace period")).toBe("grace");
    expect(parseStatusCell("PENDING-PAYMENT")).toBe("pending_payment");
    expect(parseStatusCell("nope")).toBeNull();
  });

  it("checks real calendar dates", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2026-1-5")).toBe(false);
  });

  it("validates database results", () => {
    expect(parseImportDbResults([{ row: 2, result: "imported", member_id: "x", member_no: "SAA-1" }])).toEqual([
      { row: 2, result: "imported" },
    ]);
    expect(parseImportDbResults([{ row: "2", result: "ok" }])).toBeNull();
    expect(parseImportDbResults(null)).toBeNull();
  });
});

describe("buildImportReport", () => {
  it("merges the pre-checks with the database results", () => {
    const prepared = prepare([
      "Ana Sample,ana@example.com,Regular,,,,",
      "Ben Sample,,Regular,,,,",
      "Cora Sample,cora@example.com,Regular,,,,",
      "Dan Sample,dan@example.com,Gold,,,,",
      "Eve Sample,eve@example.com,Gold,,,,",
    ], ["eve@example.com"]);
    if (!prepared.ok) throw new Error("prepare failed");
    const report = buildImportReport(prepared, [
      { row: 2, result: "imported" },
      { row: 4, result: "duplicate" },
      { row: 5, result: "error", message: 'The level "Gold" is full: it allows at most 10 members.' },
    ]);
    expect(report).toMatchObject({ totalRows: 5, imported: 1, duplicates: 2, errors: 2 });
    expect(report.lines.map((l) => l.text)).toEqual([
      "Row 3: The email is missing.",
      "Row 4: A member of this organization already uses this email.",
      'Row 5: Not saved: The level "Gold" is full: it allows at most 10 members.',
      "Row 6: A member of this organization already uses this email.",
    ]);
  });
});

describe("checkImportFile (MEM-05-3)", () => {
  const file = (name: string, type = "", size = 100) => ({ name, type, size });

  it("accepts .csv and .txt names whatever type the browser reports", () => {
    expect(checkImportFile(file("members.csv", "text/csv"))).toBeNull();
    expect(checkImportFile(file("MEMBERS.CSV", "application/vnd.ms-excel"))).toBeNull();
    expect(checkImportFile(file("members.csv", ""))).toBeNull();
    expect(checkImportFile(file("members.txt", "text/plain"))).toBeNull();
  });

  it("accepts a name without an extension only with a CSV or text type", () => {
    expect(checkImportFile(file("members", "text/csv; charset=utf-8"))).toBeNull();
    expect(checkImportFile(file("members", "application/octet-stream"))).toMatch(/Choose a \.csv file/);
  });

  it.each([
    ["members.xls", "application/vnd.ms-excel"],
    ["members.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["photo.png", "image/png"],
    ["members.csv.exe", "application/octet-stream"],
    ["members.pdf", "text/csv"],
  ])("refuses %s (%s)", (name, type) => {
    expect(checkImportFile(file(name, type))).toMatch(/Choose a \.csv file/);
  });

  it("refuses empty files and files over 1 MB (so also over 2 MB)", () => {
    expect(checkImportFile(file("members.csv", "text/csv", 0))).toMatch(/Choose a CSV file/);
    expect(checkImportFile(file("members.csv", "text/csv", 1_000_000))).toBeNull();
    expect(checkImportFile(file("members.csv", "text/csv", 1_000_001))).toMatch(/larger than 1 MB/);
    expect(checkImportFile(file("members.csv", "text/csv", 2_500_000))).toMatch(/larger than 1 MB/);
  });
});

describe("prepareMemberImport: binary files (MEM-05-3)", () => {
  it("refuses text with NUL characters", () => {
    const result = prepare(["Ana\u0000Sample,ana@example.com,Regular,,,,"]);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/not a CSV text file/) });
  });

  it(`refuses 5,001 rows as well as ${IMPORT_MAX_ROWS + 1}`, () => {
    for (const n of [5_001, IMPORT_MAX_ROWS + 1]) {
      const rows = Array.from({ length: n }, (_, i) => `M ${i},m${i}@example.com,Regular,,,,`);
      expect(prepare(rows).ok).toBe(false);
    }
  });
});
