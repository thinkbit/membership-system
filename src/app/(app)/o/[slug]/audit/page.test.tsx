import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgSummary } from "@/lib/orgs";

/*
 * MEM-02-5: the audit log viewer as the owner sees it. Supabase is a fake whose list_audit_log()
 * returns rows newest first, like the SQL function (covered by
 * supabase/tests/audit_log_viewer.test.sql). Roles without access get 403: officer-access.test.ts.
 */

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { status: 404 });
  }),
  forbidden: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), { status: 403 });
  }),
}));

const ORG_ID = "a0000000-0000-4000-8000-000000000001";
const current = vi.hoisted(() => ({ access: "owner" }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(
    async (slug: string) =>
      ({
        id: "a0000000-0000-4000-8000-000000000001",
        slug,
        name: "Sample Alumni Association",
        logoPath: null,
        primaryColor: null,
        settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
        access: current.access,
      }) as OrgSummary,
  ),
}));

type Row = Record<string, unknown> & { id: string; created_at: string };

function row(n: number, values: Partial<Row>): Row {
  return {
    id: `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    created_at: new Date(Date.UTC(2026, 11, 10, 0, n)).toISOString(),
    actor_id: "b0000000-0000-4000-8000-000000000001",
    actor_name: "Olivia Sample",
    actor_email: "alumni.owner@example.com",
    action: "member.update",
    target_table: "members",
    target_id: "d0000000-0000-4000-8000-000000000001",
    target_label: "Ana Sample (SAA-00001)",
    before: null,
    after: null,
    ...values,
  };
}

const db = vi.hoisted(() => ({ rows: [] as Row[], calls: [] as Record<string, unknown>[], fail: false }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(fn: string, args: Record<string, unknown>) {
      db.calls.push({ fn, ...args });
      if (db.fail) return { data: null, error: { code: "42501", message: "denied" } };
      const sorted = [...db.rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      const older = args.before_created_at
        ? sorted.filter((r) => r.created_at < (args.before_created_at as string))
        : sorted;
      return { data: older.slice(0, args.max_rows as number), error: null };
    },
  })),
}));

const { default: AuditLogPage } = await import("./page");

async function render(searchParams: Record<string, string> = {}) {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- page props are built by Next */
  const element = await AuditLogPage({ params: Promise.resolve({ slug: "sample-alumni" }), searchParams: Promise.resolve(searchParams) } as any);
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  current.access = "owner";
  db.calls = [];
  db.fail = false;
  db.rows = [
    row(1, {
      action: "membership_level.create",
      target_table: "membership_levels",
      target_label: "Gold",
      after: { id: "x", org_id: ORG_ID, name: "Gold", dues_centavos: 150000 },
    }),
    row(2, { action: "member.update", before: { full_name: "Ana Sampel" }, after: { full_name: "Ana Sample" } }),
    row(3, {
      action: "org_role.delete",
      target_table: "org_roles",
      target_label: "Tomas Placeholder",
      before: { role: "treasurer" },
      after: null,
    }),
    row(4, { action: "renewals.run", actor_id: null, actor_name: null, actor_email: null, target_label: null }),
  ];
});

describe("audit log viewer", () => {
  it("lists entries newest first with who, what, when and before/after values", async () => {
    const html = await render();
    expect(db.calls[0]).toMatchObject({ fn: "list_audit_log", org: ORG_ID, before_created_at: null });

    const order = ["Renewals run", "Officer role deleted", "Member edited", "Level created"].map((text) => html.indexOf(text));
    expect(order.every((index) => index > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    expect(html).toContain("Olivia Sample");
    expect(html).toContain("alumni.owner@example.com");
    expect(html).toContain("System");
    expect(html).toContain("Ana Sample (SAA-00001)");
    expect(html).toContain("Ana Sampel");
    expect(html).toContain("New record"); // the created level has no before values
    expect(html).toContain("Deleted"); // the removed officer role has no after values
    expect(html).toMatch(/₱\s?1,500\.00/);
    expect(html).toContain('dateTime="2026-12-10T00:04:00.000Z"');
    expect(html).toContain("Dec 10, 2026");
    for (const header of ["When", "Who", "Action", "Record", "Before", "After"]) {
      expect(html).toMatch(new RegExp(`<th[^>]*scope="col"[^>]*>${header}</th>`));
    }
  });

  it("scrolls the table inside its own focusable, labelled container", async () => {
    const html = await render();
    expect(html).toMatch(/<div role="region" aria-label="Audit entries \(scrolls sideways\)" tabindex="0"[^>]*class="[^"]*overflow-x-auto/);
    expect(html).toContain("<caption");
  });

  it("pages to older entries with a cursor and back to the newest", async () => {
    db.rows = Array.from({ length: 55 }, (_, i) => row(i + 1, {}));
    const first = await render();
    expect(db.calls[0]).toMatchObject({ max_rows: 51 });
    const cursor = /href="\/o\/sample-alumni\/audit\?before=([^"]+)"/.exec(first)?.[1];
    expect(cursor).toBeTruthy();

    const second = await render({ before: decodeURIComponent(cursor!) });
    expect(db.calls[1]).toMatchObject({
      before_created_at: new Date(Date.UTC(2026, 11, 10, 0, 6)).toISOString(),
      before_id: "f0000000-0000-4000-8000-000000000006",
    });
    expect(second).toMatch(/<a[^>]*href="\/o\/sample-alumni\/audit"[^>]*>.*Newest entries/);
    // The last page has no link to older entries (the button stays, disabled).
    expect(second).not.toMatch(/href="\/o\/sample-alumni\/audit\?before=/);
  });

  it("ignores a malformed cursor and shows the newest page", async () => {
    await render({ before: "drop table" });
    expect(db.calls[0]).toMatchObject({ before_created_at: null, before_id: null });
  });

  it("shows an empty state when nothing is logged", async () => {
    db.rows = [];
    expect(await render()).toContain("Nothing logged yet");
  });

  it("throws (error.tsx) when the log cannot be read", async () => {
    db.fail = true;
    await expect(render()).rejects.toThrow("Could not load the audit log.");
  });

  it.each(["admin", "treasurer", "member", "platform_admin"])("answers 403 to %s before reading anything", async (access) => {
    current.access = access;
    await expect(render()).rejects.toMatchObject({ status: 403 });
    expect(db.calls).toEqual([]);
  });
});
