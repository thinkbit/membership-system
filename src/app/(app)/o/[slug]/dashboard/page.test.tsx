import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgSummary } from "@/lib/orgs";

/*
 * MEM-10-3 security checks of the org dashboard page (server side):
 *   - the KPIs and the three reports are loaded only for officers and platform admins; a member
 *     is redirected to their own member dashboard (/) and none of the report loaders run (their database functions also
 *     refuse members with 42501 = HTTP 403, see supabase/tests/dashboard_reports_security.test.sql);
 *   - the org id handed to every loader is the one of the org loaded by slug for this user, so no
 *     request value can point the reports at another org; an org the user is not part of is a 404;
 *   - the report date (?asOf=) is checked on the server: a bad value shows a plain message and the
 *     reports use today instead of crashing.
 */

const ORG_ID = "a0000000-0000-4000-8000-000000000001";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { redirectTo: url });
  }),
  notFound: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { status: 404 });
  }),
  forbidden: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), { status: 403 });
  }),
}));
vi.mock("next/navigation", () => nav);

const current = vi.hoisted(() => ({ access: "owner" as string | null }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    current.access === null
      ? null
      : ({
          id: ORG_ID,
          slug,
          name: "Sample Alumni",
          logoPath: null,
          primaryColor: null,
          settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
          access: current.access,
        } as OrgSummary),
  ),
  accessLabel: (access: string) => access,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq"]) builder[name] = () => builder;
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ count: 2, error: null }).then(resolve);
    return { from: () => builder };
  }),
}));

const loaders = vi.hoisted(() => ({
  getDashboardKpis: vi.fn(async () => ({
    byStatus: [],
    totalMembers: 0,
    renewalsDue: 0,
    renewalWindow: { from: "2026-12-16", to: "2027-01-14" },
    duesThisMonth: 0,
    duesThisYear: 0,
    monthPeriod: { start: "", end: "" },
    yearPeriod: { start: "", end: "" },
    error: null,
  })),
  getMemberFlow: vi.fn(),
  getRetention: vi.fn(),
  getDuesAgeing: vi.fn(),
}));
vi.mock("@/lib/dashboard", () => ({ getDashboardKpis: loaders.getDashboardKpis }));
vi.mock("@/lib/reports", () => ({
  getMemberFlow: loaders.getMemberFlow,
  getRetention: loaders.getRetention,
  getDuesAgeing: loaders.getDuesAgeing,
}));

const { default: OrgDashboardPage } = await import("./page");

async function renderPage(query: Record<string, string | string[]> = {}, slug = "sample-alumni") {
  return (await OrgDashboardPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(query),
  } as PageProps<"/o/[slug]/dashboard">)) as ReactElement;
}

/** Every element in a (not yet rendered) server component tree. */
function elements(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
  } else if (isValidElement(node)) {
    out.push(node);
    const props = node.props as Record<string, unknown>;
    for (const value of Object.values(props)) {
      if (isValidElement(value) || Array.isArray(value)) elements(value as ReactNode, out);
    }
  }
  return out;
}

function named(tree: ReactElement, name: string): ReactElement<Record<string, unknown>>[] {
  return elements(tree).filter(
    (e) => typeof e.type === "function" && (e.type as { name?: string }).name === name,
  ) as ReactElement<Record<string, unknown>>[];
}

const REPORTS = ["MemberFlowReport", "RetentionReport", "DuesAgeingReport"];

beforeEach(() => {
  current.access = "owner";
  vi.clearAllMocks();
});

describe("who gets the reports", () => {
  it.each(["owner", "admin", "treasurer", "platform_admin"])("%s: KPIs and the three reports for this org", async (access) => {
    current.access = access;
    const tree = await renderPage();
    expect(loaders.getDashboardKpis).toHaveBeenCalledWith(ORG_ID, expect.any(Date));
    for (const name of REPORTS) {
      const [report] = named(tree, name);
      expect(report?.props).toEqual({ orgId: ORG_ID, asOf: null });
    }
  });

  it("member: redirected to their own member dashboard before any KPI or report is loaded", async () => {
    current.access = "member";
    await expect(renderPage({ asOf: "2026-11-30" })).rejects.toMatchObject({ redirectTo: "/" });
    expect(nav.redirect).toHaveBeenCalledWith("/");
    expect(loaders.getDashboardKpis).not.toHaveBeenCalled();
  });

  it("someone outside the org (or a crafted slug): 404 before anything is loaded", async () => {
    current.access = null;
    await expect(renderPage({}, "another-org")).rejects.toMatchObject({ status: 404 });
    expect(loaders.getDashboardKpis).not.toHaveBeenCalled();
  });

  it("ignores any org id sent in the query string", async () => {
    const tree = await renderPage({ org: "b0000000-0000-4000-8000-0000000000bb", orgId: "b0000000-0000-4000-8000-0000000000bb" });
    for (const name of REPORTS) expect(named(tree, name)[0].props.orgId).toBe(ORG_ID);
  });
});

describe("report date (?asOf=)", () => {
  it("a valid past date goes to every report", async () => {
    const tree = await renderPage({ asOf: "2026-01-31" });
    for (const name of REPORTS) expect(named(tree, name)[0].props).toEqual({ orgId: ORG_ID, asOf: "2026-01-31" });
    expect(named(tree, "FieldError")[0]?.props.message).toBeFalsy();
  });

  it.each(["2026-02-30", "not-a-date", "2999-01-01", "1990-01-01"])(
    "%j: a plain error under the field and today's reports, no crash",
    async (asOf) => {
      const tree = await renderPage({ asOf });
      const [error] = named(tree, "FieldError");
      expect(error.props).toMatchObject({ id: "asOf", message: expect.stringMatching(/Showing today's figures instead\.$/) });
      for (const name of REPORTS) expect(named(tree, name)[0].props.asOf).toBeNull();
      // The field shows what was typed so it can be corrected, and is marked invalid.
      const input = elements(tree).find((e) => (e.props as { id?: string }).id === "asOf" && (e.props as { name?: string }).name === "asOf");
      expect(input?.props).toMatchObject({ defaultValue: asOf, "aria-invalid": true });
    },
  );
});
