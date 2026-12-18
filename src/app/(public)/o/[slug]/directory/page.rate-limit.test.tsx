import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-SEC: the public directory search form is rate-limited per network. The 11th search in a
 * minute from one address shows "Too many searches" and lists nobody; the plain first page (no
 * search, filter or page number) is not counted. The real src/lib/rate-limit.ts runs against a fake
 * hit_rate_limit() that counts like the database function.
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

const req = vi.hoisted(() => ({ ip: "203.0.113.7" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nf-client-connection-ip": req.ip }) }));
vi.mock("@/lib/env", () => ({ getRateLimitSecret: () => "test-secret-not-real" }));
vi.mock("@/lib/org-logo", () => ({ getOrgLogoUrl: async () => null }));
vi.mock("@/lib/public-org", () => ({
  getPublicOrganization: async (slug: string) =>
    slug === "sample-alumni" ? { slug, name: "Sample Alumni Association", logoPath: null, primaryColor: null } : null,
}));

const lookups = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/member-directory", () => ({
  getPublicDirectory: async (slug: string) => {
    lookups.count++;
    if (slug !== "sample-alumni") return null;
    return {
      org: { slug, name: "Sample Alumni Association", logoPath: null, primaryColor: null },
      page: { rows: [], total: 0, page: 1, pageSize: 25, levels: [], batches: [] },
    };
  },
}));
vi.mock("@/components/member-directory/directory-results", () => ({ DirectoryResults: () => <p>RESULTS</p> }));
vi.mock("@/components/member-directory/directory-search-form", () => ({ DirectorySearchForm: () => <form>SEARCH</form> }));

const db = vi.hoisted(() => ({ counts: new Map<string, number>() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(_name: string, args: { action: string; client_key: string }) {
      const key = `${args.action}:${args.client_key}`;
      const hits = (db.counts.get(key) ?? 0) + 1;
      db.counts.set(key, hits);
      return { data: hits <= 10, error: null };
    },
  })),
}));

const { default: PublicDirectoryPage } = await import("./page");

async function render(query: Record<string, string>): Promise<string> {
  const element = await PublicDirectoryPage({
    params: Promise.resolve({ slug: "sample-alumni" }),
    searchParams: Promise.resolve(query),
  } as Parameters<typeof PublicDirectoryPage>[0]);
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  db.counts.clear();
  lookups.count = 0;
  req.ip = "203.0.113.7";
});

describe("public directory rate limit", () => {
  it("refuses the 11th search in a minute from one address with a clear message", async () => {
    for (let i = 0; i < 10; i++) expect(await render({ q: `name ${i}` })).toContain("RESULTS");
    const html = await render({ q: "another" });
    expect(html).toContain("Too many searches");
    expect(html).toContain("Too many attempts from your network. Wait a minute, then try again.");
    expect(html).not.toContain("RESULTS");
    expect(html).toContain('href="/o/sample-alumni/directory"');
    expect(lookups.count).toBe(10);
  });

  it("counts filters and later pages too", async () => {
    for (let i = 0; i < 10; i++) await render({ page: String(i + 2) });
    expect(await render({ batch: "2010" })).toContain("Too many searches");
  });

  it("never limits the plain first page", async () => {
    for (let i = 0; i < 15; i++) expect(await render({})).toContain("RESULTS");
    expect(db.counts.size).toBe(0);
  });

  it("does not block another address", async () => {
    for (let i = 0; i < 11; i++) await render({ q: "x" });
    req.ip = "198.51.100.20";
    expect(await render({ q: "x" })).toContain("RESULTS");
  });
});
