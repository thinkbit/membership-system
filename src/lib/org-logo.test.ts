import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-SEC: bucket org-logos is private. Logos are shown through short-lived signed URLs, never the
 * /object/public/ URL (which a private bucket refuses). Storage RLS deciding who may sign which
 * logo is checked in supabase/tests/security_hardening.test.sql.
 */

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

const sb = vi.hoisted(() => ({
  calls: [] as { bucket: string; path: string; seconds: number }[],
  result: { data: { signedUrl: "https://abc.supabase.co/storage/v1/object/sign/org-logos/x.png?token=t" }, error: null } as {
    data: { signedUrl: string } | null;
    error: { name: string; message: string } | null;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    storage: {
      from: (bucket: string) => ({
        async createSignedUrl(path: string, seconds: number) {
          sb.calls.push({ bucket, path, seconds });
          return sb.result;
        },
      }),
    },
  }),
}));

const { getOrgLogoUrl, ORG_LOGO_URL_SECONDS } = await import("./org-logo");

beforeEach(() => {
  sb.calls = [];
  sb.result = { data: { signedUrl: "https://abc.supabase.co/storage/v1/object/sign/org-logos/x.png?token=t" }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getOrgLogoUrl", () => {
  it("returns a short-lived signed URL from the private org-logos bucket", async () => {
    const url = await getOrgLogoUrl("a0000000-0000-4000-8000-000000000001/logo.png");
    expect(url).toContain("/object/sign/");
    expect(url).not.toContain("/object/public/");
    expect(sb.calls).toEqual([
      { bucket: "org-logos", path: "a0000000-0000-4000-8000-000000000001/logo.png", seconds: ORG_LOGO_URL_SECONDS },
    ]);
    expect(ORG_LOGO_URL_SECONDS).toBeLessThanOrEqual(3600);
  });

  it("returns null without a logo, and makes no call", async () => {
    expect(await getOrgLogoUrl(null)).toBeNull();
    expect(await getOrgLogoUrl("")).toBeNull();
    expect(sb.calls).toHaveLength(0);
  });

  it("returns null when Storage refuses (the banner shows initials)", async () => {
    sb.result = { data: null, error: { name: "StorageApiError", message: "Object not found" } };
    expect(await getOrgLogoUrl("a0000000-0000-4000-8000-000000000001/old.png")).toBeNull();
  });
});
