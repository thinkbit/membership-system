import { formatPhp } from "@/lib/domain/money";
import { formatPlainDate } from "@/lib/domain/plain-date";

/**
 * MEM-09: the outbox viewer. Every email the app produces is a row in membership.outbox with
 * status "queued"; nothing is ever delivered to a real inbox. This file turns a row into what the
 * recipient would read. Rows written by MEM-09 (templates, announcements) and by the renewal job
 * (MEM-07-4) carry their own `subject` and `text`; older rows only have raw fields, which are
 * listed in plain words instead.
 */

export const OUTBOX_STATUSES = ["queued", "sent", "failed"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const OUTBOX_STATUS_LABELS: Record<OutboxStatus, string> = {
  queued: "Queued (simulated)",
  sent: "Marked sent (simulated)",
  failed: "Failed",
};

export const OUTBOX_PAGE_SIZE = 25;

/** Labels for the template keys the app writes. */
const TEMPLATE_LABELS: Record<string, string> = {
  "org.template": "Email template",
  announcement: "Announcement",
  "renewal.reminder": "Renewal reminder",
  "renewal.board_reminder": "Renewal reminder (renewals board)",
  "application.approved": "Application approved",
  "application.rejected": "Application not approved",
  "payment.confirmed": "Payment confirmed",
  "payment.rejected": "Payment not confirmed",
  officer_invite: "Officer invitation",
  // Sample rows in supabase/seed.sql.
  renewal_reminder: "Renewal reminder",
  application_received: "Application received",
};

type Payload = Record<string, unknown>;

function asPayload(payload: unknown): Payload {
  return payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Payload) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** "Email template: Welcome", "Announcement", "Renewal reminder", or the raw key when unknown. */
export function outboxTemplateLabel(template: string, payload: unknown): string {
  const p = asPayload(payload);
  if (template === "org.template" && text(p.template_name)) return `Email template: ${p.template_name as string}`;
  return TEMPLATE_LABELS[template] ?? template;
}

function humanize(key: string): string {
  const words = key.replace(/_centavos$/, "").replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (key.endsWith("_centavos") && typeof value === "number" && Number.isSafeInteger(value)) return formatPhp(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatPlainDate(value);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

export type OutboxEmail = { subject: string; text: string; templateLabel: string };

/**
 * The email as the recipient reads it. Uses the stored subject and text when the row has them;
 * otherwise the template's name as subject and the payload's fields as "Label: value" lines
 * (ids left out, amounts in ₱, dates as "31 Dec 2026"). Always plain text.
 */
export function outboxEmail(row: { template: string; payload: unknown }): OutboxEmail {
  const p = asPayload(row.payload);
  const templateLabel = outboxTemplateLabel(row.template, p);
  const subject = text(p.subject) ?? templateLabel;
  const body = text(p.text);
  if (body) return { subject, text: body, templateLabel };

  const lines = Object.entries(p)
    .filter(([key]) => key !== "subject" && key !== "text" && key !== "id" && !key.endsWith("_id"))
    .map(([key, value]) => {
      const formatted = formatValue(key, value);
      return formatted === null ? null : `${humanize(key)}: ${formatted}`;
    })
    .filter((line): line is string => line !== null);
  return { subject, text: lines.length > 0 ? lines.join("\n") : "(This email has no text.)", templateLabel };
}

const MANILA_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** A timestamp in Asia/Manila written out: "15 Dec 2026, 9:00 AM". "—" when missing or invalid. */
export function formatManilaDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const parts = Object.fromEntries(MANILA_PARTS.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

/** Status filter from the URL; anything else means "all". */
export function parseOutboxStatus(value: unknown): OutboxStatus | null {
  return typeof value === "string" && (OUTBOX_STATUSES as readonly string[]).includes(value)
    ? (value as OutboxStatus)
    : null;
}

/** Page number from the URL: a positive integer, 1 otherwise. */
export function parsePageNumber(value: unknown): number {
  const n = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : 1;
  return n >= 1 ? n : 1;
}
