import { describe, expect, it } from "vitest";

import { MEMBER_STATUSES } from "./member-status";
import { memberStatusExplanation } from "./member-status-explanation";
import { formatPlainDate } from "./plain-date";
import { renewalReminderEmail, renewalReminderSubject, renewalReminderText } from "./renewal-reminder-email";

// MEM-07-4: readable reminder emails, plain dates and status explanations.

describe("formatPlainDate", () => {
  it("writes dates as 31 Dec 2026, like membership.format_plain_date()", () => {
    expect(formatPlainDate("2026-12-31")).toBe("31 Dec 2026");
    expect(formatPlainDate("2027-01-01")).toBe("1 Jan 2027");
    expect(formatPlainDate("2026-09-05")).toBe("5 Sep 2026");
    expect(formatPlainDate("2028-02-29T00:00:00Z")).toBe("29 Feb 2028");
  });

  it("shows a dash for empty or impossible dates", () => {
    expect(formatPlainDate(null)).toBe("—");
    expect(formatPlainDate("")).toBe("—");
    expect(formatPlainDate("31/12/2026")).toBe("—");
    expect(formatPlainDate("2027-02-29")).toBe("—");
  });
});

const FIELDS = {
  orgName: "Sample Club",
  memberName: "Ana Cruz",
  memberNo: "SAA-00001",
  levelName: "Regular",
  expiresOn: "2026-12-31",
  daysLeft: 7,
  invoiceNo: "INV-00012",
  amountCentavos: 150050,
  dueOn: "2026-12-31",
  graceDays: 30,
};

// The exact text membership.renewal_reminder_text() returns for the same values (checked on
// Postgres 16); keep both in sync.
const SQL_TEXT_7_DAYS = [
  "Hi Ana Cruz,",
  "Your Regular membership with Sample Club (member no. SAA-00001) ends in 7 days, on 31 Dec 2026.",
  "Renewal invoice INV-00012: ₱1,500.50, due 31 Dec 2026.",
  "If it is not paid by then, your membership moves to a grace period and lapses 30 days after the expiry date. Paying the invoice keeps it active.",
  "This is an automatic reminder from Sample Club.",
].join("\n\n");

describe("renewal reminder email", () => {
  it("matches the SQL wording: amount in ₱ with 2 decimals, expiry as 31 Dec 2026", () => {
    expect(renewalReminderSubject(FIELDS)).toBe("Your Sample Club membership ends on 31 Dec 2026");
    expect(renewalReminderText(FIELDS)).toBe(SQL_TEXT_7_DAYS);
  });

  it("says today on the expiry date and handles no member number and no grace period", () => {
    const today = { ...FIELDS, daysLeft: 0, memberNo: null, amountCentavos: 50000, graceDays: 0 };
    expect(renewalReminderSubject(today)).toBe("Your Sample Club membership ends today, 31 Dec 2026");
    expect(renewalReminderText(today)).toBe(
      [
        "Hi Ana Cruz,",
        "Your Regular membership with Sample Club ends today, 31 Dec 2026.",
        "Renewal invoice INV-00012: ₱500.00, due 31 Dec 2026.",
        "If it is not paid by then, your membership lapses the next day.",
        "This is an automatic reminder from Sample Club.",
      ].join("\n\n"),
    );
    expect(renewalReminderText({ ...FIELDS, daysLeft: 1 })).toContain("ends tomorrow, 31 Dec 2026.");
  });

  it("uses the stored subject and text of new outbox rows", () => {
    expect(renewalReminderEmail({ subject: "S", text: "T", amount_centavos: 1 })).toEqual({ subject: "S", text: "T" });
  });

  it("renders older rows from their raw fields, never showing centavos or ISO dates", () => {
    const email = renewalReminderEmail({
      org_name: "Sample Club",
      member_name: "Ana Cruz",
      member_no: "SAA-00001",
      level_name: "Regular",
      expires_on: "2026-12-31",
      days_left: 30,
      milestone: 30,
      invoice_no: "INV-00012",
      amount_centavos: 50000,
      due_on: "2026-12-31",
    });
    expect(email?.subject).toBe("Your Sample Club membership ends on 31 Dec 2026");
    expect(email?.text).toContain("Renewal invoice INV-00012: ₱500.00, due 31 Dec 2026.");
    expect(email?.text).not.toMatch(/\d{4}-\d{2}-\d{2}|50000/);
  });

  it("ignores payloads that are not reminders", () => {
    expect(renewalReminderEmail(null)).toBeNull();
    expect(renewalReminderEmail([])).toBeNull();
    expect(renewalReminderEmail({ org_name: "Sample Club" })).toBeNull();
  });
});

describe("memberStatusExplanation", () => {
  it("explains Grace and Lapsed in plain words for officers and members", () => {
    for (const audience of ["officer", "member"] as const) {
      expect(memberStatusExplanation("grace", audience)).toMatch(/grace period/);
      expect(memberStatusExplanation("lapsed", audience)).toMatch(/renewal/);
    }
    expect(memberStatusExplanation("grace", "member")).toMatch(/^Your membership/);
  });

  it("returns nothing for the other statuses", () => {
    for (const status of MEMBER_STATUSES.filter((s) => s !== "grace" && s !== "lapsed")) {
      expect(memberStatusExplanation(status)).toBeNull();
    }
  });
});
