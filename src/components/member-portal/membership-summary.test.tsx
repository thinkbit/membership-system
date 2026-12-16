import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildDashboardSummary } from "@/lib/domain/member-portal";
import type { PortalMembership } from "@/lib/member-portal";

import { MembershipSummary } from "./membership-summary";

/* MEM-08-4: with several memberships, each action link names its org through the card heading. */

const membership = (memberId: string, orgName: string): PortalMembership => ({
  memberId,
  orgId: `org-${memberId}`,
  orgName,
  orgSlug: "sample",
  orgLogoPath: null,
  orgColor: null,
  memberNo: "SAA-00001",
  fullName: "Ana Sample",
  joinedOn: "2026-01-15",
  directoryEnabled: false,
  summary: buildDashboardSummary({
    member: { status: "active", expires_on: "2027-01-14" },
    levelName: "Regular",
    invoices: [],
    now: new Date("2026-12-10T02:00:00Z"),
  }),
});

describe("MembershipSummary", () => {
  const html = renderToStaticMarkup(
    <MembershipSummary membership={membership("m1", "Sample Alumni Association")} linkTitle headingLevel="h2" />,
  );

  it("describes the invoices, card and details links with the org heading", () => {
    expect(html).toMatch(/<h2[^>]*id="membership-m1-title"[^>]*>[\s\S]*Sample Alumni Association/);
    for (const href of ["/memberships/m1/invoices", "/card#card-m1", "/memberships/m1"]) {
      const link = new RegExp(`<a[^>]*data-slot="button"[^>]*href="${href.replace("#", "\\#")}"[^>]*>`).exec(html)?.[0] ?? "";
      expect(link, href).toContain('aria-describedby="membership-m1-title"');
    }
  });

  it("keeps link names short, without the org name inside them", () => {
    expect(html).toMatch(/>View open invoices<\/a>/);
    expect(html).toMatch(/>Membership card<\/a>/);
  });

  it("gives the actions 44 px touch targets on phones", () => {
    const actions = html.match(/<a[^>]*data-slot="button"[^>]*>/g) ?? [];
    expect(actions.length).toBeGreaterThanOrEqual(4);
    for (const a of actions) expect(a).toContain("h-11 sm:h-9");
  });
});

describe("MembershipSummary: member directory link (MEM-08-5)", () => {
  const render = (directoryEnabled: boolean, status: "active" | "grace" | "lapsed" | "pending_payment") => {
    const m = membership("m1", "Sample Alumni Association");
    return renderToStaticMarkup(
      <MembershipSummary
        membership={{ ...m, directoryEnabled, summary: { ...m.summary, status } }}
        linkTitle
        headingLevel="h2"
      />,
    );
  };

  it("shows the directory when the org has turned it on and the member is in good standing", () => {
    for (const status of ["active", "grace"] as const) {
      const html = render(true, status);
      expect(html, status).toMatch(
        /<a(?=[^>]*href="\/memberships\/m1\/directory")(?=[^>]*aria-describedby="membership-m1-title")[^>]*>/,
      );
      expect(html, status).toContain("Member directory");
    }
  });

  it("hides it while the directory is off (the default) or the member is not in good standing", () => {
    expect(render(false, "active")).not.toContain("Member directory");
    expect(render(true, "lapsed")).not.toContain("Member directory");
    expect(render(true, "pending_payment")).not.toContain("Member directory");
  });
});
