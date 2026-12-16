/** Dates are shown in Asia/Manila (UTC+8), whatever the server's time zone is. */
const manilaDate = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" });

export function formatManilaDate(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? "" : manilaDate.format(date);
}
