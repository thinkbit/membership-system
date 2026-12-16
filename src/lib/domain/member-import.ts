import { z } from "zod";

import { isBlankCsvRow, parseCsv, unescapeCsvCell } from "./csv";
import { MEMBER_STATUS_LABELS, MEMBER_STATUSES, type MemberStatus } from "./member-status";

/**
 * Member CSV import rules (MEM-05-2): file limits, the accepted columns, and row-by-row checks
 * (required fields, email format, level by name, status, dates, duplicates by email). Pure, so it
 * is unit tested; the server action reads the file and the org's levels and emails, then sends the
 * valid rows to membership.import_members(), which checks duplicates again in the database.
 */

/** Largest CSV accepted (1 MB, about 10,000 typical rows: well above the row cap). */
export const IMPORT_MAX_BYTES = 1_000_000;
/** Most member rows per file (blank lines not counted). The database function has the same cap. */
export const IMPORT_MAX_ROWS = 1_000;

/** File name endings accepted by the import (MEM-05-3). */
const IMPORT_EXTENSIONS = ["csv", "txt"] as const;
/** Types browsers report for CSV files (Windows reports .csv as application/vnd.ms-excel). */
const IMPORT_MIME_TYPES = ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"] as const;

/**
 * Server-side check of the uploaded file before it is read (MEM-05-3). A name with an extension
 * must end in .csv (or .txt); a name without one needs a CSV/text type. So an Excel file
 * (members.xls, which browsers also report as application/vnd.ms-excel) or a picture is refused
 * with a clear message instead of being read as text. Returns the message, or null when the file
 * may be read.
 */
export function checkImportFile(file: { name: string; type: string; size: number }): string | null {
  if (file.size === 0) return "Choose a CSV file to import.";
  if (file.size > IMPORT_MAX_BYTES) return "The file is larger than 1 MB. Split it into smaller files and import each one.";
  const name = file.name.trim().toLowerCase();
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1) : "";
  const type = file.type.split(";")[0].trim().toLowerCase();
  const ok = extension
    ? IMPORT_EXTENSIONS.some((e) => e === extension)
    : IMPORT_MIME_TYPES.some((t) => t === type);
  return ok ? null : "Choose a .csv file. In Excel or Google Sheets, use “Save as” or “Download” → CSV.";
}

export const IMPORT_NAME_MAX_LENGTH = 200;
export const IMPORT_EMAIL_MAX_LENGTH = 254;
export const IMPORT_BATCH_MAX_LENGTH = 50;

/** Statuses a CSV may set. New members cannot start as applicants or rejected applications. */
export const IMPORT_STATUSES = ["active", "grace", "lapsed", "suspended", "archived"] as const satisfies readonly MemberStatus[];
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export type ImportField = "full_name" | "email" | "level" | "batch" | "status" | "joined_on" | "expires_on";

/** Header names accepted for each column, after normalizeHeader(). The export's headers are included. */
const HEADER_ALIASES: Record<ImportField, readonly string[]> = {
  full_name: ["full_name", "name", "fullname", "member_name"],
  email: ["email", "email_address", "e_mail"],
  level: ["level", "membership_level", "level_name"],
  batch: ["batch", "batch_year", "class"],
  status: ["status"],
  joined_on: ["joined_on", "joined", "join_date", "date_joined", "member_since"],
  expires_on: ["expires_on", "expires", "expiry", "expiry_date", "expiration_date"],
};

const REQUIRED_FIELDS: readonly ImportField[] = ["full_name", "email", "level"];

/** Columns of the export that the import deliberately ignores (numbers come from the org counter). */
const KNOWN_IGNORED = new Set(["member_no", "member_number", "no"]);

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  full_name: "name",
  email: "email",
  level: "level",
  batch: "batch",
  status: "status",
  joined_on: "joined date",
  expires_on: "expiry date",
};

/** "Member no." -> "member_no", " E-mail Address " -> "e_mail_address". */
export function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export type ImportLevel = { id: string; name: string; active: boolean };

/** A row that passed every check, shaped for membership.import_members(). */
export type ImportCandidate = {
  row: number;
  full_name: string;
  email: string;
  level_id: string;
  batch: string | null;
  status: ImportStatus;
  joined_on: string | null;
  expires_on: string | null;
};

export type ImportIssueKind = "error" | "duplicate";
export type ImportIssue = { row: number; kind: ImportIssueKind; message: string };

export type PreparedImport =
  | {
      ok: true;
      /** Data rows read (blank lines not counted). */
      totalRows: number;
      candidates: ImportCandidate[];
      /** Every problem, in row order; a row can have several. */
      issues: ImportIssue[];
      /** Header names that are not used (shown as a note). */
      ignoredColumns: string[];
    }
  | { ok: false; error: string };

const emailSchema = z.email();

/** A real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y >= 1900 && y <= 2200;
}

/** "Grace period", "grace", "PENDING-PAYMENT" -> the status value, or null. */
export function parseStatusCell(value: string): MemberStatus | null {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const byValue = MEMBER_STATUSES.find((s) => s === key);
  if (byValue) return byValue;
  return MEMBER_STATUSES.find((s) => MEMBER_STATUS_LABELS[s].toLowerCase() === value.trim().toLowerCase()) ?? null;
}

/** Duplicate message for an email that already belongs to a member of the org. */
const ALREADY_A_MEMBER = "A member of this organization already uses this email.";

/** "4, 5 and 9" */
function listRows(rows: readonly number[]): string {
  return rows.length < 2 ? rows.join("") : `${rows.slice(0, -1).join(", ")} and ${rows[rows.length - 1]}`;
}

/** A database message as a sentence: capital first letter, full stop at the end. */
function sentence(text: string): string {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

const importStatusList = IMPORT_STATUSES.map((s) => MEMBER_STATUS_LABELS[s]).join(", ");

/** Lowercased, trimmed email: the key for duplicate checks (the DB unique index is on lower(email)). */
export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Reads the CSV text and checks every row. `existingEmails` holds the org's member emails, already
 * passed through emailKey(). Returns a file-level error when the file cannot be used at all (no
 * header, a required column missing, too many rows, broken quotes).
 */
export function prepareMemberImport(
  text: string,
  levels: readonly ImportLevel[],
  existingEmails: ReadonlySet<string>,
): PreparedImport {
  // NUL characters never occur in CSV text (and Postgres refuses them): this is a binary file.
  if (text.includes("\u0000")) {
    return { ok: false, error: "This is not a CSV text file. In Excel or Google Sheets, use “Save as” or “Download” → CSV." };
  }
  const parsed = parseCsv(text, { maxRows: IMPORT_MAX_ROWS + 1 });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  // Spreadsheet row numbers: the header is row 1, so the first member is row 2.
  const numbered = parsed.rows.map((cells, index) => ({ cells, row: index + 1 })).filter((r) => !isBlankCsvRow(r.cells));
  if (numbered.length === 0) return { ok: false, error: "The file is empty. Add a header row and at least one member." };

  const [header, ...dataRows] = numbered;
  if (dataRows.length === 0) return { ok: false, error: "The file has a header row but no members." };
  if (dataRows.length > IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `The file has more than ${IMPORT_MAX_ROWS.toLocaleString("en-PH")} members. Split it into smaller files and import each one.`,
    };
  }

  // Which column holds which field. The first matching column wins.
  const columnOf = new Map<ImportField, number>();
  const ignoredColumns: string[] = [];
  header.cells.forEach((raw, index) => {
    const key = normalizeHeader(raw);
    const field = (Object.keys(HEADER_ALIASES) as ImportField[]).find((f) => HEADER_ALIASES[f].includes(key));
    if (field && !columnOf.has(field)) columnOf.set(field, index);
    else if (raw.trim() && !KNOWN_IGNORED.has(key)) ignoredColumns.push(raw.trim());
  });

  const missing = REQUIRED_FIELDS.filter((f) => !columnOf.has(f));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `The header row needs these columns: ${missing.map((f) => HEADER_ALIASES[f][0]).join(", ")}. Download the template to see the expected columns.`,
    };
  }

  const levelByName = new Map(levels.map((l) => [l.name.trim().toLowerCase(), l]));
  const activeLevelNames = levels.filter((l) => l.active).map((l) => l.name);

  const issues: ImportIssue[] = [];
  const checked: { candidate: ImportCandidate | null; row: number; key: string | null }[] = [];

  for (const { cells, row } of dataRows) {
    const cell = (field: ImportField) => {
      const index = columnOf.get(field);
      return index === undefined ? "" : unescapeCsvCell((cells[index] ?? "").trim());
    };
    const errors: string[] = [];

    const fullName = cell("full_name").replace(/\s+/g, " ");
    if (!fullName) errors.push("The name is missing.");
    else if (fullName.length > IMPORT_NAME_MAX_LENGTH) errors.push(`The name is longer than ${IMPORT_NAME_MAX_LENGTH} characters.`);

    const email = cell("email");
    let key: string | null = null;
    if (!email) errors.push("The email is missing.");
    else if (email.length > IMPORT_EMAIL_MAX_LENGTH || !emailSchema.safeParse(email).success) {
      errors.push(`The email "${email.slice(0, 60)}" is not a valid email address.`);
    } else key = emailKey(email);

    const levelName = cell("level");
    let levelId: string | null = null;
    if (!levelName) errors.push("The level is missing.");
    else {
      const level = levelByName.get(levelName.toLowerCase());
      if (!level) {
        errors.push(
          `The level "${levelName.slice(0, 60)}" does not exist in this organization. ${
            activeLevelNames.length ? `Use one of: ${activeLevelNames.join(", ")}.` : "Create the level first."
          }`,
        );
      } else if (!level.active) errors.push(`The level "${level.name}" is archived. Use an active level.`);
      else levelId = level.id;
    }

    const batch = cell("batch");
    if (batch.length > IMPORT_BATCH_MAX_LENGTH) errors.push(`The batch is longer than ${IMPORT_BATCH_MAX_LENGTH} characters.`);

    const statusText = cell("status");
    let status: ImportStatus = "active";
    if (statusText) {
      const parsedStatus = parseStatusCell(statusText);
      const importable = IMPORT_STATUSES.find((s) => s === parsedStatus);
      if (!parsedStatus) errors.push(`The status "${statusText.slice(0, 40)}" is not a status you can import. Use one of: ${importStatusList}.`);
      else if (!importable) errors.push(`The status "${MEMBER_STATUS_LABELS[parsedStatus]}" cannot be imported. Use one of: ${importStatusList}.`);
      else status = importable;
    }

    const dates: Partial<Record<"joined_on" | "expires_on", string | null>> = {};
    for (const field of ["joined_on", "expires_on"] as const) {
      const value = cell(field);
      if (!value) dates[field] = null;
      else if (!isIsoDate(value)) errors.push(`The ${IMPORT_FIELD_LABELS[field]} "${value.slice(0, 20)}" is not a valid date. Write it as YYYY-MM-DD, like 2026-01-31.`);
      else dates[field] = value;
    }
    if (dates.joined_on && dates.expires_on && dates.expires_on < dates.joined_on) {
      errors.push("The expiry date is before the joined date.");
    }

    for (const message of errors) issues.push({ row, kind: "error", message });

    checked.push({
      row,
      key,
      candidate:
        errors.length === 0 && key && levelId
          ? {
              row,
              full_name: fullName,
              email: email.trim(),
              level_id: levelId,
              batch: batch || null,
              status,
              joined_on: dates.joined_on ?? null,
              expires_on: dates.expires_on ?? null,
            }
          : null,
    });
  }

  // Duplicates: an email already in the org, or one that appears on more than one row of the file
  // (then none of those rows is imported: the file does not say which one is right).
  const rowsByEmail = new Map<string, number[]>();
  for (const { key, row } of checked) {
    if (key) rowsByEmail.set(key, [...(rowsByEmail.get(key) ?? []), row]);
  }
  const duplicateRows = new Set<number>();
  for (const { key, row } of checked) {
    if (!key) continue;
    if (existingEmails.has(key)) {
      issues.push({ row, kind: "duplicate", message: ALREADY_A_MEMBER });
      duplicateRows.add(row);
    }
    const sameEmail = rowsByEmail.get(key) ?? [];
    if (sameEmail.length > 1) {
      const others = sameEmail.filter((r) => r !== row);
      issues.push({
        row,
        kind: "duplicate",
        message:
          others.length === 1
            ? `The same email is also on row ${others[0]}, so neither row was imported.`
            : `The same email is also on rows ${listRows(others)}, so none of these rows were imported.`,
      });
      duplicateRows.add(row);
    }
  }

  issues.sort((a, b) => a.row - b.row);
  const candidates = checked.flatMap(({ candidate }) => (candidate && !duplicateRows.has(candidate.row) ? [candidate] : []));
  return { ok: true, totalRows: dataRows.length, candidates, issues, ignoredColumns };
}

/** One line of the report: "Row 4: The email is missing." */
export function formatImportIssue(issue: ImportIssue): string {
  return `Row ${issue.row}: ${issue.message}`;
}

/** The template offered for download: the header and one fake example row. */
export const IMPORT_TEMPLATE_CSV =
  "full_name,email,level,batch,status,joined_on,expires_on\r\n" +
  "Juana Sample,juana.sample@example.com,Regular,2010,Active,2026-01-15,2026-12-31\r\n";

export type ImportReport = {
  totalRows: number;
  imported: number;
  duplicates: number;
  errors: number;
  /** Every problem row by row, already formatted. */
  lines: { row: number; kind: ImportIssueKind; text: string }[];
  ignoredColumns: string[];
};

/** Result rows from membership.import_members(). */
export type ImportDbResult = { row: number; result: "imported" | "duplicate" | "error"; message?: string };

const dbResultSchema = z.array(
  z.object({
    row: z.number().int(),
    result: z.enum(["imported", "duplicate", "error"]),
    message: z.string().optional(),
  }),
);

/** Validates what the database returned; null when it has an unexpected shape. */
export function parseImportDbResults(value: unknown): ImportDbResult[] | null {
  const parsed = dbResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Merges the checks done before saving with what the database reported (a row can still turn out
 * to be a duplicate when someone added the same email a moment ago, or hit a full level).
 */
export function buildImportReport(
  prepared: Extract<PreparedImport, { ok: true }>,
  dbResults: readonly ImportDbResult[],
): ImportReport {
  const issues: ImportIssue[] = [...prepared.issues];
  let imported = 0;
  for (const r of dbResults) {
    if (r.result === "imported") imported += 1;
    else if (r.result === "duplicate") {
      issues.push({ row: r.row, kind: "duplicate", message: ALREADY_A_MEMBER });
    } else {
      issues.push({ row: r.row, kind: "error", message: r.message ? `Not saved: ${sentence(r.message)}` : "Not saved. Import this row again." });
    }
  }
  issues.sort((a, b) => a.row - b.row);

  const rowKinds = new Map<number, ImportIssueKind>();
  for (const issue of issues) {
    // A row with any error counts as an error row; otherwise it is a duplicate.
    if (rowKinds.get(issue.row) !== "error") rowKinds.set(issue.row, issue.kind);
  }
  const kinds = [...rowKinds.values()];
  return {
    totalRows: prepared.totalRows,
    imported,
    duplicates: kinds.filter((k) => k === "duplicate").length,
    errors: kinds.filter((k) => k === "error").length,
    lines: issues.map((issue) => ({ row: issue.row, kind: issue.kind, text: formatImportIssue(issue) })),
    ignoredColumns: prepared.ignoredColumns,
  };
}
