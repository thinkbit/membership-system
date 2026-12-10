import { z } from "zod";

import { manilaToday, type IsoDate } from "./dashboard";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "./member-status";
import { formatPhp } from "./money";
import { LOGO_TYPES, sniffImageType, type LogoMime } from "./organization-settings";

/**
 * Member portal (MEM-08): the dashboard summary of one membership and the profile form rules.
 * Pure functions only; the pages and server actions load the data and call these.
 */

// ---------------------------------------------------------------------------------------------
// Dashboard summary
// ---------------------------------------------------------------------------------------------

export type InvoiceStatus = "open" | "paid" | "waived" | "void";

export type DashboardInvoice = { amount_centavos: number; status: InvoiceStatus | string };

export type OpenDues = { totalCentavos: number; count: number };

/** Sum of the member's open invoices (paid, waived and void ones are not owed). */
export function openDuesTotal(invoices: readonly DashboardInvoice[]): OpenDues {
  let totalCentavos = 0;
  let count = 0;
  for (const invoice of invoices) {
    if (invoice.status !== "open") continue;
    if (!Number.isSafeInteger(invoice.amount_centavos) || invoice.amount_centavos < 0) {
      throw new RangeError(`Invalid invoice amount: ${invoice.amount_centavos}`);
    }
    totalCentavos += invoice.amount_centavos;
    count += 1;
  }
  if (!Number.isSafeInteger(totalCentavos)) throw new RangeError("Open dues total is too large");
  return { totalCentavos, count };
}

const isoDateSchema = z.iso.date();
const DAY_MS = 24 * 60 * 60 * 1000;

function toUtcDay(date: IsoDate): number {
  const day = date.slice(0, 10);
  if (!isoDateSchema.safeParse(day).success) throw new RangeError(`Invalid date: ${date}`);
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Whole calendar days from `today` to `expiresOn` (both Manila dates, "YYYY-MM-DD").
 * 0 = expires today, negative = already expired, null = no end date (e.g. lifetime level).
 */
export function daysUntilExpiry(expiresOn: IsoDate | null | undefined, today: IsoDate): number | null {
  if (!expiresOn) return null;
  return Math.round((toUtcDay(expiresOn) - toUtcDay(today)) / DAY_MS);
}

/** Short text for the expiry countdown: "Expires today", "12 days left", "Expired 3 days ago". */
export function describeExpiry(days: number | null): string {
  if (days === null) return "No end date";
  if (days === 0) return "Expires today";
  if (days === 1) return "1 day left";
  if (days > 1) return `${days} days left`;
  if (days === -1) return "Expired yesterday";
  return `Expired ${-days} days ago`;
}

/** How soon the member should act: "soon" within 30 days of expiry, "expired" after it. */
export type ExpiryTone = "none" | "ok" | "soon" | "expired";

export const EXPIRY_SOON_DAYS = 30;

export function expiryTone(days: number | null): ExpiryTone {
  if (days === null) return "none";
  if (days < 0) return "expired";
  if (days < EXPIRY_SOON_DAYS) return "soon";
  return "ok";
}

export type DashboardSummaryInput = {
  member: { status: MemberStatus; expires_on: string | null };
  levelName: string | null;
  invoices: readonly DashboardInvoice[];
  now: Date;
};

export type DashboardSummary = {
  status: MemberStatus;
  statusLabel: string;
  levelName: string;
  expiresOn: IsoDate | null;
  daysUntilExpiry: number | null;
  expiryText: string;
  expiryTone: ExpiryTone;
  openDues: OpenDues & { formatted: string };
};

/** Everything the dashboard shows for one membership, computed for Manila "today". */
export function buildDashboardSummary({ member, levelName, invoices, now }: DashboardSummaryInput): DashboardSummary {
  const expiresOn = member.expires_on ? member.expires_on.slice(0, 10) : null;
  const days = daysUntilExpiry(expiresOn, manilaToday(now));
  const dues = openDuesTotal(invoices);
  return {
    status: member.status,
    statusLabel: MEMBER_STATUS_LABELS[member.status],
    levelName: levelName ?? "No level",
    expiresOn,
    daysUntilExpiry: days,
    expiryText: describeExpiry(days),
    expiryTone: expiryTone(days),
    openDues: { ...dues, formatted: formatPhp(dues.totalCentavos) },
  };
}

// ---------------------------------------------------------------------------------------------
// Route params
// ---------------------------------------------------------------------------------------------

const uuidSchema = z.uuid();

/** True for a well-formed uuid. Pages 404 on anything else before querying. */
export function isUuid(value: unknown): value is string {
  return uuidSchema.safeParse(value).success;
}

// ---------------------------------------------------------------------------------------------
// Profile form (display name + phone)
// ---------------------------------------------------------------------------------------------

export const DISPLAY_NAME_MAX = 100;

/** Same characters as the DB check profiles_phone_format, plus a digit count. */
const PHONE_PATTERN = /^\+?[0-9 ()-]{7,20}$/;

export const profileSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(DISPLAY_NAME_MAX, `Use ${DISPLAY_NAME_MAX} characters or fewer.`)
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Remove special characters from your name."),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .refine(
      (v) => v === "" || (PHONE_PATTERN.test(v) && countDigits(v) >= 7 && countDigits(v) <= 15),
      "Enter a phone number such as 0917 123 4567 or +63 917 123 4567.",
    )
    .transform((v) => (v === "" ? null : v)),
});

function countDigits(value: string): number {
  return value.replace(/\D/g, "").length;
}

export type ProfileInput = z.infer<typeof profileSchema>;
export type ProfileFieldErrors = Partial<Record<"display_name" | "phone", string>>;

export function parseProfile(
  input: unknown,
): { ok: true; data: ProfileInput } | { ok: false; errors: ProfileFieldErrors } {
  const parsed = profileSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: ProfileFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "display_name" || key === "phone") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

// ---------------------------------------------------------------------------------------------
// Profile photo
// ---------------------------------------------------------------------------------------------

export const MEMBER_PHOTO_BUCKET = "member-photos";
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** Accepted photo types (same as the member-photos bucket). */
export const PHOTO_TYPES: Readonly<Record<LogoMime, string>> = LOGO_TYPES;

/** Returns an error message, or null when the photo is acceptable. Type is read from the bytes. */
export function validatePhotoFile(file: { size: number }, bytes: Uint8Array): string | null {
  if (file.size === 0 || bytes.length === 0) return "Choose a photo to upload.";
  if (file.size > PHOTO_MAX_BYTES || bytes.length > PHOTO_MAX_BYTES) return "The photo must be 2 MB or smaller.";
  if (sniffImageType(bytes) === null) return "Upload a JPG, PNG or WebP image.";
  return null;
}

/** Object path in member-photos: <org_id>/<member_id>/<file>, as the storage policies require. */
export function memberPhotoPath(orgId: string, memberId: string, fileId: string, mime: LogoMime): string {
  if (!isUuid(orgId) || !isUuid(memberId)) throw new RangeError("Photo path needs an org id and a member id");
  if (!/^[A-Za-z0-9-]{1,64}$/.test(fileId)) throw new RangeError("Invalid file id");
  return `${orgId}/${memberId}/${fileId}.${PHOTO_TYPES[mime]}`;
}

/** Initials for the avatar fallback: "Ana Sample" -> "AS", "ana@example.com" -> "A". */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => w[0]!.toUpperCase()).join("") || "?";
}
