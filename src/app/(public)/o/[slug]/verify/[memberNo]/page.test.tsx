import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { formatMemberDate } from "@/lib/domain/member-list";
import { verifyClientKey } from "@/lib/verify-rate-limit";

/*
 * MEM-08-3: the public verify page as a signed-out visitor sees it. Supabase is a fake with two
 * orgs whose verify_member() behaves like the SQL function (member numbers are looked up only in
 * the slug's org, and a 31st lookup per client key is refused with VR001); the real function is
 * covered by supabase/tests/member_portal_access.test.sql.
 */

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn((): never => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
}));

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => request.headers) }));

const ORGS = {
  "sample-alumni": { id: "org-a", name: "Sample Alumni Association" },
  "sample-cycling": { id: "org-b", name: "Sample Cycling Club" },
} as const;

vi.mock("@/lib/public-org", () => ({
  getPublicOrganization: vi.fn(async (slug: string) => {
    const org = ORGS[slug as keyof typeof ORGS];
    return org ? { slug, name: org.name, logoPath: null, primaryColor: null } : null;
  }),
}));

type FakeMember = {
  org: string;
  member_no: string;
  full_name: string;
  level: string;
  status: string;
  email: string;
  phone: string;
  expires_on: string;
};

const db = vi.hoisted(() => ({
  members: [] as FakeMember[],
  calls: [] as Record<string, unknown>[],
  hits: new Map<string, number>(),
  fail: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(fn: string, args: { org_slug: string; member_number: string; client_key: string }) {
      if (fn !== "verify_member") throw new Error(`unexpected rpc ${fn}`);
      db.calls.push(args);
      if (db.fail) return { data: null, error: { code: "08006", message: "connection to 10.0.0.5 failed" } };
      const hits = (db.hits.get(args.client_key) ?? 0) + 1;
      db.hits.set(args.client_key, hits);
      if (hits > 30) return { data: null, error: { code: "VR001", message: "Too many member checks" } };
      const org = ORGS[args.org_slug as keyof typeof ORGS];
      const rows = db.members
        .filter((m) => org && m.org === org.id && m.member_no === args.member_number.toUpperCase())
        .filter((m) => ["active", "grace", "lapsed", "suspended"].includes(m.status))
        // Extra columns a buggy function might return must never reach the page.
        .map((m) => ({
          full_name: m.full_name,
          level_name: m.level,
          standing: m.status === "active" || m.status === "grace" ? "active" : "lapsed",
          email: m.email,
          phone: m.phone,
          expires_on: m.expires_on,
        }));
      return { data: rows, error: null };
    },
  })),
}));

const { default: VerifyMemberPage } = await import("./page");

async function render(slug: string, memberNo: string): Promise<string> {
  const element = await VerifyMemberPage({ params: Promise.resolve({ slug, memberNo }) } as Parameters<typeof VerifyMemberPage>[0]);
  return renderToStaticMarkup(element);
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => {
  request.headers = new Headers({ "x-nf-client-connection-ip": "203.0.113.7" });
  db.calls = [];
  db.hits = new Map();
  db.fail = false;
  db.members = [
    {
      org: "org-a",
      member_no: "SAA-00001",
      full_name: "Ana Sample",
      level: "Regular",
      status: "active",
      email: "ana.sample@example.com",
      phone: "+63 917 555 0101",
      expires_on: "2027-06-30",
    },
    {
      org: "org-a",
      member_no: "SAA-00002",
      full_name: "Ben Sample",
      level: "Student",
      status: "suspended",
      email: "ben.sample@example.com",
      phone: "+63 917 555 0102",
      expires_on: "2026-01-31",
    },
    {
      org: "org-b",
      member_no: "SCC-00001",
      full_name: "Carla Sample",
      level: "Rider",
      status: "active",
      email: "carla.sample@example.com",
      phone: "+63 917 555 0103",
      expires_on: "2027-03-31",
    },
  ];
});

describe("verify page", () => {
  it("shows only name, level and Active", async () => {
    const html = await render("sample-alumni", "SAA-00001");
    expect(html).toMatch(/data-testid="verify-name"[^>]*>Ana Sample</);
    expect(html).toMatch(/data-testid="verify-level"[^>]*>Regular</);
    expect(text(html)).toContain("Active");
    for (const secret of ["ana.sample@example.com", "917 555", "2027-06-30", formatMemberDate("2027-06-30"), "expires"]) {
      expect(html).not.toContain(secret);
    }
  });

  it("shows Lapsed for a member who is not in good standing", async () => {
    const html = await render("sample-alumni", "SAA-00002");
    expect(text(html)).toContain("Lapsed");
    expect(text(html)).not.toContain("Active");
  });

  it("looks up the number only in the slug's org: an Org B number under Org A shows not found", async () => {
    await expect(render("sample-alumni", "SCC-00001")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(db.calls).toEqual([expect.objectContaining({ org_slug: "sample-alumni", member_number: "SCC-00001" })]);
    // The same number under its own org is found.
    expect(await render("sample-cycling", "SCC-00001")).toContain("Carla Sample");
  });

  it("shows not found for an unknown org without looking up the member", async () => {
    await expect(render("no-such-club", "SAA-00001")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(db.calls).toHaveLength(0);
  });

  it("sends a hash of the visitor's IP, never the IP itself", async () => {
    await render("sample-alumni", "SAA-00001");
    expect(db.calls[0].client_key).toBe(verifyClientKey("203.0.113.7"));
    expect(JSON.stringify(db.calls)).not.toContain("203.0.113.7");
  });

  it("is rate-limited per IP: lookup 31 shows 'Too many checks' and no member data", async () => {
    for (let i = 0; i < 30; i++) await render("sample-alumni", "SAA-00001");
    const html = await render("sample-alumni", "SAA-00001");
    expect(text(html)).toContain("Too many checks");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("Ana Sample");
    expect(html).not.toContain('data-testid="verify-status"');
  });

  it("still answers a visitor from another IP when one IP is over the limit", async () => {
    for (let i = 0; i < 31; i++) await render("sample-alumni", "SAA-00001");
    request.headers = new Headers({ "x-nf-client-connection-ip": "198.51.100.20" });
    expect(await render("sample-alumni", "SAA-00001")).toContain("Ana Sample");
  });

  it("hands other lookup failures to the error page without showing their details", async () => {
    db.fail = true;
    const failure = render("sample-alumni", "SAA-00001");
    await expect(failure).rejects.toThrow("Could not verify this member.");
    await expect(failure).rejects.not.toThrow(/10\.0\.0\.5/);
  });
});

// MEM-08-4: status is text with an icon, never colour alone.
describe("verify page status", () => {
  const statusBlock = (html: string) => /data-testid="verify-status"[^>]*>([\s\S]*?)<\/dd>/.exec(html)?.[1] ?? "";

  it("shows Active as text with a check icon and a plain sentence", async () => {
    const html = await render("sample-alumni", "SAA-00001");
    const status = statusBlock(html);
    expect(text(status).trim()).toBe("Active");
    expect(status).toMatch(/<svg(?=[^>]*aria-hidden="true")(?=[^>]*lucide-badge-check)[^>]*>/);
    expect(html).toContain("This membership is in good standing.");
  });

  it("shows Lapsed as text with a warning icon and a plain sentence", async () => {
    const html = await render("sample-alumni", "SAA-00002");
    const status = statusBlock(html);
    expect(text(status).trim()).toBe("Lapsed");
    expect(status).toMatch(/<svg(?=[^>]*aria-hidden="true")(?=[^>]*lucide-circle-alert)[^>]*>/);
    expect(html).toContain("This membership is not in good standing right now.");
  });
});
