/**
 * MEM-07-4: a date written the way people read it in reminders and status reasons: "31 Dec 2026",
 * "1 Jan 2027". Same output as membership.format_plain_date() in SQL (to_char 'FMDD Mon YYYY');
 * keep both in sync. English month abbreviations on purpose (Intl's en-GB says "Sept").
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "2026-12-31" (or an ISO timestamp starting with that date) -> "31 Dec 2026"; anything else -> "—". */
export function formatPlainDate(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return "—";
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "—";
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
