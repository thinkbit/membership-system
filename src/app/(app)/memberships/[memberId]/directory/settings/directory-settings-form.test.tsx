import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { directoryFieldOptions } from "@/lib/domain/member-directory";

/* MEM-08-5: the member's field choices are labelled checkboxes, usable with Tab and Space. */

vi.mock("./actions", () => ({ saveDirectorySettings: vi.fn() }));

const { DirectorySettingsForm } = await import("./directory-settings-form");

const COURSE = "d0000000-0000-4000-8000-000000000011";
const options = directoryFieldOptions([{ id: COURSE, label: "Course / Degree", fieldType: "text", showInDirectory: true }]);

const render = (optIn: boolean, fields: string[]) =>
  renderToStaticMarkup(
    <DirectorySettingsForm
      memberId="e0000000-0000-4000-8000-000000000005"
      orgName="Sample Alumni Association"
      options={options}
      initial={{ optIn, fields: fields as never }}
    />,
  );

const checkbox = (html: string, id: string) => new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? "";

describe("DirectorySettingsForm", () => {
  it("has a labelled opt-in checkbox that explains who sees the listing", () => {
    const html = render(false, []);
    expect(html).toMatch(/<label[^>]*for="opt_in"[^>]*>List me in the Sample Alumni Association member directory<\/label>/);
    expect(checkbox(html, "opt_in")).toContain('type="checkbox"');
    expect(checkbox(html, "opt_in")).not.toContain("checked");
    expect(checkbox(html, "opt_in")).toContain('aria-describedby="opt_in-hint"');
  });

  it("has one labelled checkbox per field inside a fieldset with a legend", () => {
    const html = render(true, ["level", "email"]);
    expect(html).toMatch(/<fieldset[^>]*>\s*<legend[^>]*>Details to show with your name<\/legend>/);
    expect(html.match(/name="fields"/g)).toHaveLength(options.length);
    for (const option of options) {
      const id = `field-${option.key.replace(/[^a-z0-9-]/gi, "-")}`;
      expect(html, option.key).toMatch(new RegExp(`<label[^>]*for="${id}"[^>]*>${option.label.replace("/", "\\/")}`));
      expect(checkbox(html, id)).toContain(`value="${option.key}"`);
    }
    expect(checkbox(html, "opt_in")).toContain('checked=""');
    expect(checkbox(html, "field-level")).toContain('checked=""');
    expect(checkbox(html, "field-email")).toContain('checked=""');
    expect(checkbox(html, "field-batch")).not.toContain("checked");
  });

  it("marks email and phone as members only and submits with a real button", () => {
    const html = render(false, []);
    expect(html.match(/Members only/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*type="submit"[\s\S]*Save directory settings/);
  });
});
