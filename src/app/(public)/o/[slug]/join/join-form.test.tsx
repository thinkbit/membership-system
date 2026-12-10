import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Confirmation, JoinForm } from "./join-form";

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

describe("JoinForm markup (MEM-04-4)", () => {
  const html = renderToStaticMarkup(
    <JoinForm
      slug="sample-alumni"
      orgName="Sample Alumni Association"
      initialLevelId=""
      levels={[
        { id: "c1", name: "Regular", description: null, duesLabel: "₱500.00 / year", needsReview: false },
        { id: "c2", name: "Associate", description: null, duesLabel: "₱300.00 / year", needsReview: true },
      ]}
      fields={[
        { id: "f1", label: "Course / Degree", fieldType: "text", options: [], required: true },
        { id: "f2", label: "Shirt size", fieldType: "choice", options: ["S", "M"], required: false },
        { id: "f3", label: "Graduation date", fieldType: "date", options: [], required: false },
      ]}
    />,
  );

  it("makes every text input, select and the submit button 44 px tall", () => {
    const controls = [...(html.match(/<input[^>]*>/g) ?? []), ...(html.match(/<select[^>]*>/g) ?? [])].filter(
      (tag) => !/type="(radio|checkbox)"/.test(tag),
    );
    expect(controls).toHaveLength(5); // name, email, text, date, choice
    for (const tag of controls) expect(tag).toMatch(/class="[^"]*\bh-11\b/);
    const submit = (html.match(/<button[^>]*>/g) ?? []).find((tag) => tag.includes('type="submit"'));
    expect(submit).toMatch(/class="[^"]*\bh-11\b/);
  });

  it("is one column on phones: the two-column level grid starts at the sm breakpoint", () => {
    expect(html).toContain("grid gap-3 sm:grid-cols-2");
    expect(html).not.toMatch(/class="[^"]*(?<!sm:|md:|lg:)grid-cols-2/);
  });

  it("shows the whole privacy notice before the consent checkbox", () => {
    const notice = html.indexOf('id="privacy-notice"');
    const checkbox = html.indexOf('name="consent"');
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(checkbox);
    expect(html).toContain("Data Privacy Act of 2012 (RA 10173)");
    expect(html).not.toMatch(/id="privacy-notice"[^>]*(overflow|max-h|hidden)/);
  });

  it("says in the checkbox label what the applicant agrees to", () => {
    const label = html.match(/<label[^>]*>(?:(?!<\/label>).)*name="consent"(?:(?!<\/label>).)*<\/label>/)?.[0] ?? "";
    expect(label.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")).toContain(
      "agree that Sample Alumni Association may use my name, email address, chosen level and answers to review my application and manage my membership",
    );
    expect(label).toContain('aria-describedby="privacy-notice"');
  });

  it("gives each level radio an id so focus can move to it on an error", () => {
    expect(html).toContain('id="level-c1"');
    expect(html).toContain('id="level-c2"');
  });
});
