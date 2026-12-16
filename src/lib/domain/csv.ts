/**
 * CSV reading and writing (RFC 4180) for member import and export (MEM-05-2). Pure, no
 * dependencies, so it can be unit tested and used on the server.
 */

/** Byte order mark: written at the start of exports so Excel opens UTF-8 (ñ, accents) correctly. */
export const CSV_BOM = "﻿";

/** Cells starting with one of these are run as formulas by Excel, LibreOffice and Google Sheets. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell, safe to open in a spreadsheet: text that starts like a formula (= + - @, tab, CR)
 * gets a leading apostrophe so it is shown as text and never run (CSV/formula injection), and
 * cells with a comma, quote or line break are quoted with inner quotes doubled.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Rows to CSV text with CRLF line ends (what spreadsheets expect). */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n") + "\r\n";
}

/**
 * Undoes the apostrophe escapeCsvCell adds, so an exported file can be imported again unchanged:
 * "'=SUM(A1)" -> "=SUM(A1)". Other apostrophes (O'Brien) are kept.
 */
export function unescapeCsvCell(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** True for a row with no text in any cell (an empty line, or only commas and spaces). */
export function isBlankCsvRow(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === "");
}

export type CsvParseResult = { ok: true; rows: string[][] } | { ok: false; error: string };

/**
 * Parses CSV text into rows of cells. Handles a BOM, CRLF/LF/CR line ends, quoted cells with
 * commas, quotes ("") and line breaks. Blank lines are kept as `[""]` so row numbers still match the
 * spreadsheet; callers skip them with isBlankCsvRow(). Stops once more than `maxRows` non-blank
 * rows (header included) are read, so a huge file is not parsed in full only to be refused.
 */
export function parseCsv(input: string, { maxRows = Number.POSITIVE_INFINITY } = {}): CsvParseResult {
  const text = input.startsWith(CSV_BOM) ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let cellStarted = false;
  let i = 0;

  let nonBlank = 0;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    if (!isBlankCsvRow(row)) nonBlank += 1;
    row = [];
    cell = "";
    cellStarted = false;
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && !cellStarted) {
      inQuotes = true;
      cellStarted = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      cellStarted = false;
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      endRow();
      if (nonBlank > maxRows) return { ok: true, rows };
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += ch;
    cellStarted = true;
    i += 1;
  }

  if (inQuotes) return { ok: false, error: "A quoted value is never closed. Check the quotes in the file." };
  if (cellStarted || cell !== "" || row.length > 0) endRow();
  return { ok: true, rows };
}
