import { formatPhp } from "@/lib/domain/money";
import { formatPlainDate } from "@/lib/domain/plain-date";

/**
 * MEM-07-4: the renewal reminder email (outbox template `renewal.reminder`) as people read it:
 * amount in ₱ with 2 decimals, dates as "31 Dec 2026". The daily job stores `subject` and `text`
 * in the payload (membership.renewal_reminder_subject() / renewal_reminder_text(), same wording;
 * keep both in sync). Rows queued before MEM-07-4 have only the raw fields; they are rendered here
 * from those, so every reminder reads the same in a viewer.
 */
export const RENEWAL_REMINDER_TEMPLATE = "renewal.reminder";

export type RenewalReminderFields = {
  orgName: string;
  memberName: string;
  memberNo: string | null;
  levelName: string;
  expiresOn: string;
  daysLeft: number;
  invoiceNo: string;
  amountCentavos: number;
  dueOn: string;
  /** The org's grace days when the reminder was queued; null when not known (older rows). */
  graceDays: number | null;
};

export function renewalReminderSubject(f: Pick<RenewalReminderFields, "orgName" | "expiresOn" | "daysLeft">): string {
  return f.daysLeft <= 0
    ? `Your ${f.orgName} membership ends today, ${formatPlainDate(f.expiresOn)}`
    : `Your ${f.orgName} membership ends on ${formatPlainDate(f.expiresOn)}`;
}

function endsPhrase(daysLeft: number): string {
  if (daysLeft <= 0) return " ends today, ";
  if (daysLeft === 1) return " ends tomorrow, ";
  return ` ends in ${daysLeft} days, on `;
}

function dayWord(n: number): string {
  return n === 1 ? "day" : "days";
}

export function renewalReminderText(f: RenewalReminderFields): string {
  const memberNo = f.memberNo ? ` (member no. ${f.memberNo})` : "";
  let afterExpiry: string;
  if (f.graceDays === null) {
    afterExpiry = "If it is not paid by then, your membership moves to a grace period and then lapses. Paying the invoice keeps it active.";
  } else if (f.graceDays <= 0) {
    afterExpiry = "If it is not paid by then, your membership lapses the next day.";
  } else {
    afterExpiry = `If it is not paid by then, your membership moves to a grace period and lapses ${f.graceDays} ${dayWord(f.graceDays)} after the expiry date. Paying the invoice keeps it active.`;
  }
  return [
    `Hi ${f.memberName},`,
    `Your ${f.levelName} membership with ${f.orgName}${memberNo}${endsPhrase(f.daysLeft)}${formatPlainDate(f.expiresOn)}.`,
    `Renewal invoice ${f.invoiceNo}: ${formatPhp(f.amountCentavos)}, due ${formatPlainDate(f.dueOn)}.`,
    afterExpiry,
    `This is an automatic reminder from ${f.orgName}.`,
  ].join("\n\n");
}

export type RenewalReminderEmail = { subject: string; text: string };

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

/**
 * The email of one `renewal.reminder` outbox row: the stored subject and text when present,
 * otherwise built from the raw payload fields. Null when the payload is not a reminder.
 */
export function renewalReminderEmail(payload: unknown): RenewalReminderEmail | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  const storedSubject = str(p.subject);
  const storedText = str(p.text);
  if (storedSubject && storedText) return { subject: storedSubject, text: storedText };

  const orgName = str(p.org_name);
  const expiresOn = str(p.expires_on);
  const daysLeft = int(p.days_left);
  const amountCentavos = int(p.amount_centavos);
  if (!orgName || !expiresOn || daysLeft === null || amountCentavos === null) return null;
  const fields: RenewalReminderFields = {
    orgName,
    memberName: str(p.member_name) ?? "member",
    memberNo: str(p.member_no),
    levelName: str(p.level_name) ?? "",
    expiresOn,
    daysLeft,
    invoiceNo: str(p.invoice_no) ?? "—",
    amountCentavos,
    dueOn: str(p.due_on) ?? expiresOn,
    graceDays: int(p.grace_days),
  };
  return { subject: storedSubject ?? renewalReminderSubject(fields), text: storedText ?? renewalReminderText(fields) };
}
