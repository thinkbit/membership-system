import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { SLUG_MAX_LENGTH } from "@/lib/domain/organization";

import { NewOrganizationForm } from "./new-organization-form";

// The server action pulls in Supabase and auth; the form only needs a function reference.
vi.mock("@/app/(app)/o/actions", () => ({ createOrganization: vi.fn() }));

describe("NewOrganizationForm", () => {
  it("limits the web address input to the slug max length (MEM-B02)", () => {
    const html = renderToStaticMarkup(<NewOrganizationForm />);
    const slugInput = html.match(/<input[^>]*id="slug"[^>]*>/)?.[0];

    expect(slugInput).toBeDefined();
    expect(SLUG_MAX_LENGTH).toBe(63);
    expect(slugInput).toContain(`maxLength="${SLUG_MAX_LENGTH}"`);
  });
});
