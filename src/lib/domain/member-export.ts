import { toCsv, CSV_BOM } from "./csv";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "./member-status";

/**
 * Members CSV export (MEM-05-2): the columns, one row per member, every cell escaped by toCsv()
 * (formula-like text gets a leading apostrophe). Headers are names the import also accepts, so an
 * exported file can be edited and imported into another organization.
 */

export const EXPORT_HEADERS = ["Member no.", "Name", "Email", "Level", "Status", "Batch", "Joined", "Expires"] as const;

/** Most rows one export returns; far above any club, it only stops a runaway query. */
export const EXPORT_MAX_ROWS = 20_000;

export type ExportMember = {
  member_no: string | null;
  full_name: string;
  email: string;
  level_id: string;
  status: MemberStatus;
  batch: string | null;
  joined_on: string | null;
  expires_on: string | null;
};

export function membersToCsv(members: readonly ExportMember[], levelName: ReadonlyMap<string, string>): string {
  const rows = members.map((m) => [
    m.member_no,
    m.full_name,
    m.email,
    levelName.get(m.level_id) ?? "",
    MEMBER_STATUS_LABELS[m.status],
    m.batch,
    m.joined_on,
    m.expires_on,
  ]);
  return CSV_BOM + toCsv([[...EXPORT_HEADERS], ...rows]);
}

/** "members-sample-alumni-2026-12-15.csv" (date in Asia/Manila). */
export function exportFileName(slug: string, now = new Date()): string {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const safeSlug = slug.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "org";
  return `members-${safeSlug}-${date}.csv`;
}
