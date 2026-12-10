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

  it("offers Approve and Reject buttons that name the applicant for screen readers", () => {
    const text = (button: string) => button.replace(/<[^>]+>/g, "");
    const buttons = html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    const approve = buttons.find((b) => text(b).startsWith("Approve"));
    const reject = buttons.find((b) => text(b).startsWith("Reject"));
    // Visible text first, then the name in a screen-reader-only span: "Approve Juana Prueba".
    expect(text(approve ?? "")).toBe("Approve Juana Prueba");
    expect(text(reject ?? "")).toBe("Reject Juana Prueba");
    expect(approve).toContain('<span class="sr-only"> Juana Prueba</span>');
    // No aria-label that would hide the visible text from voice control users.
    expect(approve).not.toContain("aria-label");
  });

  it("asks for confirmation: the buttons only open a dialog and do not submit", () => {
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toContain('type="button"');
    expect(html).not.toContain('type="submit"');
  });

  it("makes the buttons 44 px tall on phones", () => {
    for (const button of html.match(/<button[^>]*>/g) ?? []) expect(button).toMatch(/class="[^"]*\bh-11\b/);
  });
});
