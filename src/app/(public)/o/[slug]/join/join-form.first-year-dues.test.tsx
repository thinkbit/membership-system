import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { firstInvoiceNote, firstYearDues } from "@/lib/domain/first-year-dues";

import { JoinForm } from "./join-form";

/*
 * MEM-03-5: the join page tells the visitor what their first invoice will be when it is
 * pro-rated (calendar-year org, yearly level), inside the level's radio label so screen readers
 * read it with the level. Levels whose first invoice is the full dues show no extra line.
 */

vi.mock("@/app/(public)/o/[slug]/join/actions", () => ({ submitApplication: vi.fn() }));

const note = (membershipYear: "calendar" | "anniversary", period: "year" | "month" | "lifetime", needsReview = false) =>
  firstInvoiceNote(firstYearDues({ duesCentavos: 120_000, period, membershipYear, joinDate: "2026-07-15" }), { needsReview });

describe("firstInvoiceNote", () => {
  it("explains the July pro-rating in a calendar-year org", () => {
    expect(note("calendar", "year")).toBe(
      "First invoice: ₱600.00 for 6 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00).",
    );
  });

  it("says the amount holds if approved this month for levels an officer reviews", () => {
    expect(note("calendar", "year", true)).toBe(
      "First invoice: ₱600.00 for 6 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00), if approved this month.",
    );
  });

  it("is null for anniversary-year orgs and for monthly and lifetime levels", () => {
    expect(note("anniversary", "year")).toBeNull();
    expect(note("calendar", "month")).toBeNull();
    expect(note("calendar", "lifetime")).toBeNull();
  });
});

describe("JoinForm with a pro-rated level", () => {
  const html = renderToStaticMarkup(
    <JoinForm
      slug="sample-alumni"
      orgName="Sample Alumni Association"
      initialLevelId=""
      levels={[
        {
          id: "c1",
          name: "Gold",
          description: null,
          duesLabel: "₱1,200.00 / year",
          firstInvoiceNote: note("calendar", "year"),
          needsReview: false,
        },
        { id: "c2", name: "Monthly", description: null, duesLabel: "₱100.00 / month", firstInvoiceNote: null, needsReview: false },
      ]}
      fields={[]}
    />,
  );
  const labels = html.match(/<label[^>]*>(?:(?!<\/label>).)*name="levelId"(?:(?!<\/label>).)*<\/label>/g) ?? [];
  const text = (s: string | undefined) => (s ?? "").replace(/<[^>]+>/g, "");

  it("puts the first-invoice line inside the pro-rated level's label", () => {
    expect(labels).toHaveLength(2);
    expect(text(labels[0])).toContain("₱1,200.00 / year");
    expect(text(labels[0])).toContain("First invoice: ₱600.00 for 6 of 12 months, to 31 December 2026");
  });

  it("shows no first-invoice line for a level that is not pro-rated", () => {
    expect(text(labels[1])).not.toContain("First invoice");
  });

  it("uses theme tokens, not hardcoded colours, for the line", () => {
    expect(html).toMatch(/<span class="block text-foreground">First invoice:/);
  });
});
