import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Confirmation } from "./join-form";

// The server action pulls in Supabase; the confirmation does not need it.
vi.mock("@/app/(public)/o/[slug]/join/actions", () => ({ submitApplication: vi.fn() }));

function text(autoApproved: boolean, email = "juana.prueba@example.com") {
  return renderToStaticMarkup(
    <Confirmation orgName="Sample Alumni Association" levelName="Regular" email={email} autoApproved={autoApproved} />,
  ).replace(/<[^>]+>/g, "");
}

describe("Confirmation (join page)", () => {
  it("names the org, level and the email the answer goes to", () => {
    expect(text(false)).toContain("Thank you for applying to Sample Alumni Association as Regular.");
    expect(text(false)).toContain("An officer will review your application. We will email juana.prueba@example.com with the decision.");
  });

  // MEM-04-3: an auto-approve level falls back to the review queue when the email is already a
  // member (or the level is full), and the visitor must not be told otherwise or told why.
  it("does not promise an approval on an auto-approve level", () => {
    const auto = text(true);
    expect(auto).not.toMatch(/is approved right away/);
    expect(auto).toMatch(/or the decision if an officer needs to review it/);
  });

  it("reads the same for any email, so it reveals nothing about existing members", () => {
    expect(text(true, "member.already@example.com").replace("member.already@example.com", "X")).toBe(
      text(true, "brand.new@example.com").replace("brand.new@example.com", "X"),
    );
  });
});
