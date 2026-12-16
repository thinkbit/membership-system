import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { alignMemberFlow } from "@/lib/domain/reports";

import { memberFlowSummary } from "./member-flow-chart";
import { DuesAgeingWidget, MemberFlowWidget, ReportSkeleton, RetentionWidget } from "./report-widgets";

/* MEM-10-2: every report widget has a loading, error, empty and data state. */

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const ERROR = "This report could not be loaded. Refresh the page to try again.";
const now = new Date("2031-06-15T04:00:00Z");

describe("ReportSkeleton", () => {
  it.each(["chart", "stat", "buckets"] as const)("%s: announces what is loading", (variant) => {
    const html = renderToStaticMarkup(<ReportSkeleton variant={variant} label="Loading dues ageing…" />);
    expect(html).toContain('role="status"');
    expect(text(html)).toBe("Loading dues ageing…");
  });
});

describe("MemberFlowWidget", () => {
  const rows = alignMemberFlow(
    [
      { month: "2030-07-01", newMembers: 2, lapsedMembers: 1 },
      { month: "2031-01-01", newMembers: 1, lapsedMembers: 0 },
      { month: "2031-06-01", newMembers: 1, lapsedMembers: 1 },
    ],
    now,
  );

  it("error: a plain alert, no chart", () => {
    const html = renderToStaticMarkup(<MemberFlowWidget result={{ data: null, error: ERROR }} />);
    expect(html).toContain('role="alert"');
    expect(text(html)).toBe(ERROR);
  });

  it("empty: says nothing happened in 12 months", () => {
    const html = renderToStaticMarkup(<MemberFlowWidget result={{ data: alignMemberFlow([], now), error: null }} />);
    expect(text(html)).toContain("No new or lapsed members in the last 12 months");
    expect(html).not.toContain('role="img"');
  });

  it("data: a labelled chart with a legend and a table of all 12 months", () => {
    const html = renderToStaticMarkup(<MemberFlowWidget result={{ data: rows, error: null }} />);
    expect(html).toContain('role="img"');
    expect(html).toContain(`aria-label="${memberFlowSummary(rows)}"`);
    expect(text(html)).toContain("New members");
    expect(text(html)).toContain("Lapsed members");
    expect(text(html)).toContain("Show the numbers as a table");
    expect(html.match(/<th[^>]*scope="row"/g)).toHaveLength(12);
    expect(text(html)).toContain("July 2030 2 1");
    expect(text(html)).toContain("June 2031 1 1");
  });

  it("summary sentence totals the months", () => {
    expect(memberFlowSummary(rows)).toContain("July 2030 to June 2031: 4 new and 2 lapsed in total");
  });
});

describe("RetentionWidget", () => {
  const window = { from: "2030-06-15", to: "2031-06-14" };

  it("error", () => {
    const html = renderToStaticMarkup(<RetentionWidget result={{ data: null, error: ERROR }} />);
    expect(html).toContain('role="alert"');
  });

  it("empty: nobody was due, still explains the formula", () => {
    const html = renderToStaticMarkup(
      <RetentionWidget result={{ data: { ...window, due: 0, renewed: 0 }, error: null }} />,
    );
    expect(text(html)).toContain("No renewals were due in the last 12 months");
    expect(text(html)).toContain("Retention rate = members who renewed ÷ members due to renew.");
    expect(text(html)).not.toContain("%");
  });

  it("data: rate, counts and the formula with the window dates", () => {
    const html = renderToStaticMarkup(
      <RetentionWidget result={{ data: { ...window, due: 9, renewed: 4 }, error: null }} />,
    );
    const t = text(html);
    expect(t).toContain("44.4%");
    expect(t).toContain("4 of 9 members due to renew did renew");
    expect(t).toContain("Retention rate = members who renewed ÷ members due to renew.");
    expect(t).toContain("between Jun 15, 2030 and Jun 14, 2031");
    expect(t).toContain("grace period count as not renewed yet");
  });
});

describe("DuesAgeingWidget", () => {
  it("error", () => {
    const html = renderToStaticMarkup(<DuesAgeingWidget result={{ data: null, error: ERROR }} />);
    expect(html).toContain('role="alert"');
  });

  it("empty: no overdue invoices", () => {
    const rows = (["0-30", "31-60", "over-60"] as const).map((bucket) => ({
      bucket,
      invoiceCount: 0,
      totalCentavos: 0,
    }));
    expect(text(renderToStaticMarkup(<DuesAgeingWidget result={{ data: rows, error: null }} />))).toContain(
      "No overdue invoices",
    );
  });

  it("data: three buckets with ₱ totals (2 decimals) and the overall total", () => {
    const rows = [
      { bucket: "0-30" as const, invoiceCount: 2, totalCentavos: 30050 },
      { bucket: "31-60" as const, invoiceCount: 1, totalCentavos: 70000 },
      { bucket: "over-60" as const, invoiceCount: 2, totalCentavos: 11002525 },
    ];
    const t = text(renderToStaticMarkup(<DuesAgeingWidget result={{ data: rows, error: null }} />));
    expect(t).toContain("0–30 days overdue ₱300.50 2 invoices");
    expect(t).toContain("31–60 days overdue ₱700.00 1 invoice");
    expect(t).toContain("Over 60 days overdue ₱110,025.25 2 invoices");
    expect(t).toContain("Total overdue: ₱111,025.75 in 5 invoices");
  });
});

/* MEM-10-4: thin data is explained in words, and the chart does not rely on colour alone. */
describe("thin data and patterns", () => {
  it("retention 0 of 6 (seed demo) says why the rate is 0% and how much one renewal moves it", () => {
    const html = renderToStaticMarkup(
      <RetentionWidget result={{ data: { from: "2025-12-16", to: "2026-12-15", due: 6, renewed: 0 }, error: null }} />,
    );
    expect(text(html)).toContain("0% 0 of 6 members due to renew did renew");
    expect(text(html)).toContain("None of the 6 members whose membership ended has paid for the next period yet");
    expect(text(html)).toContain("each renewal moves the rate by about 16.7 percentage points");
  });

  it("retention with enough members and renewals has no extra note", () => {
    const html = renderToStaticMarkup(
      <RetentionWidget result={{ data: { from: "2025-12-16", to: "2026-12-15", due: 40, renewed: 30 }, error: null }} />,
    );
    expect(html).not.toContain("retention-note");
  });

  it("chart with only lapses in one month explains the empty months and the missing new members", () => {
    const rows = alignMemberFlow([{ month: "2031-05-01", newMembers: 0, lapsedMembers: 3 }], now);
    const html = renderToStaticMarkup(<MemberFlowWidget result={{ data: rows, error: null }} />);
    expect(text(html)).toContain("No one joined in these 12 months.");
    expect(text(html)).toContain("11 of the 12 months had no new or lapsed members, so they have no bars.");
  });

  it("legend names each series' pattern and side, not only its colour", () => {
    const rows = alignMemberFlow([{ month: "2031-05-01", newMembers: 1, lapsedMembers: 3 }], now);
    const html = renderToStaticMarkup(<MemberFlowWidget result={{ data: rows, error: null }} />);
    expect(text(html)).toContain("New members (solid bars, left)");
    expect(text(html)).toContain("Lapsed members (striped bars, right)");
    expect(html).toContain("repeating-linear-gradient");
  });
});
