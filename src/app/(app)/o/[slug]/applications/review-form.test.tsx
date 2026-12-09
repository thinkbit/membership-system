import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ReviewForm } from "./review-form";

// The server action pulls in Supabase and auth; the form only needs a function reference.
vi.mock("@/app/(app)/o/[slug]/applications/actions", () => ({ reviewApplication: vi.fn() }));

describe("ReviewForm", () => {
  const html = renderToStaticMarkup(
    <ReviewForm slug="sample-alumni" applicationId="e0000000-0000-4000-8000-0000000000a1" applicantName="Juana Prueba" />,
  );

  it("has a labelled note field limited to 1000 characters", () => {
    expect(html).toMatch(/<label[^>]*for="notes-e0000000-0000-4000-8000-0000000000a1"[^>]*>Note \(required to reject\)/);
    expect(html).toMatch(/<textarea[^>]*maxLength="1000"/);
  });

  it("offers approve and reject buttons that name the applicant for screen readers", () => {
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    const approve = buttons.find((b) => b.includes('value="approve"'));
    const reject = buttons.find((b) => b.includes('value="reject"'));
    expect(approve).toContain('name="decision"');
    expect(approve).toContain('aria-label="Approve Juana Prueba"');
    expect(reject).toContain('name="decision"');
    expect(reject).toContain('aria-label="Reject Juana Prueba"');
  });
});
