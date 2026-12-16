import { describe, expect, it } from "vitest";

import {
  formatManilaDateTime,
  outboxEmail,
  outboxTemplateLabel,
  parseOutboxStatus,
  parsePageNumber,
} from "./outbox";

// MEM-09-1: how the outbox viewer shows each queued email.

describe("outboxEmail", () => {
  it("uses the stored subject and text (templates, announcements, renewal reminders)", () => {
    expect(
      outboxEmail({
        template: "org.template",
        payload: { template_name: "Welcome", subject: "Welcome, Ana", text: "Hi Ana,\nWelcome." },
      }),
    ).toEqual({ subject: "Welcome, Ana", text: "Hi Ana,\nWelcome.", templateLabel: "Email template: Welcome" });
  });

  it("lists the raw fields in plain words for older rows without text", () => {
    const email = outboxEmail({
      template: "payment.confirmed",
      payload: {
        org_name: "Sample Club",
        member_name: "Ana Sample",
        invoice_id: "c0000000-0000-4000-8000-000000000001",
        amount_centavos: 150050,
        paid_on: "2026-12-15",
        nested: { a: 1 },
      },
    });
    expect(email.subject).toBe("Payment confirmed");
    expect(email.text).toBe("Org name: Sample Club\nMember name: Ana Sample\nAmount: ₱1,500.50\nPaid on: 15 Dec 2026");
  });

  it("falls back to the raw template key and says when there is no text", () => {
    expect(outboxEmail({ template: "something.new", payload: null })).toEqual({
      subject: "something.new",
      text: "(This email has no text.)",
      templateLabel: "something.new",
    });
  });

  it("keeps HTML in the text as plain characters", () => {
    expect(outboxEmail({ template: "announcement", payload: { subject: "<b>Hi</b>", text: "<script>x</script>" } }).text).toBe(
      "<script>x</script>",
    );
  });

  it("labels the app's templates", () => {
    expect(outboxTemplateLabel("renewal.reminder", {})).toBe("Renewal reminder");
    expect(outboxTemplateLabel("officer_invite", {})).toBe("Officer invitation");
    expect(outboxTemplateLabel("org.template", {})).toBe("Email template");
  });
});

describe("formatManilaDateTime", () => {
  it("writes the time in Asia/Manila", () => {
    expect(formatManilaDateTime("2026-12-15T01:00:00Z")).toBe("15 Dec 2026, 9:00 AM");
    expect(formatManilaDateTime("2026-12-31T16:30:00Z")).toBe("1 Jan 2027, 12:30 AM");
    expect(formatManilaDateTime("2026-12-15T05:05:00Z")).toBe("15 Dec 2026, 1:05 PM");
  });

  it("shows a dash for missing or invalid times", () => {
    expect(formatManilaDateTime(null)).toBe("—");
    expect(formatManilaDateTime("not a date")).toBe("—");
  });
});

describe("URL filters", () => {
  it("accepts only known statuses", () => {
    expect(parseOutboxStatus("queued")).toBe("queued");
    expect(parseOutboxStatus("deleted")).toBeNull();
    expect(parseOutboxStatus(["queued"])).toBeNull();
  });

  it("reads page numbers safely", () => {
    expect(parsePageNumber("3")).toBe(3);
    expect(parsePageNumber("0")).toBe(1);
    expect(parsePageNumber("-2")).toBe(1);
    expect(parsePageNumber("abc")).toBe(1);
    expect(parsePageNumber(undefined)).toBe(1);
  });
});
