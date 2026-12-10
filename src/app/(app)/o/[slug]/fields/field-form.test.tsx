import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { FieldForm } from "./field-form";

// The server action pulls in Supabase; the markup does not need it.
vi.mock("@/app/(app)/o/[slug]/fields/actions", () => ({ saveCustomField: vi.fn() }));

function render(props: Partial<Parameters<typeof FieldForm>[0]> = {}) {
  return renderToStaticMarkup(
    <FieldForm
      slug="sample-alumni"
      fieldId={null}
      initialValues={{ label: "", fieldType: "text", required: false, options: "" }}
      {...props}
    />,
  );
}

describe("FieldForm markup (MEM-04-5)", () => {
  it("offers the four field types as labelled radios", () => {
    const html = render();
    const radios = html.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    expect(radios.map((tag) => /value="(\w+)"/.exec(tag)?.[1])).toEqual(["text", "choice", "date", "file"]);
    expect(html).toContain("<legend");
    expect(html).toMatch(/Text.*Choice \(pick one\).*Date.*File upload/);
  });

  it("labels the label input and says government IDs are not collected", () => {
    const html = render();
    expect(html).toMatch(/<label[^>]*for="label"[^>]*>Label<\/label>/);
    expect(html).toMatch(/<input[^>]*id="label"[^>]*aria-describedby="label-hint"/);
    expect(html.replace(/<[^>]+>/g, "")).toMatch(/Government\s+IDs \(TIN, SSS, PhilHealth, Pag-IBIG, passport/);
  });

  it("shows the options box only for choice fields", () => {
    expect(render()).not.toContain('id="options"');
    const choice = render({ initialValues: { label: "Shirt size", fieldType: "choice", required: true, options: "S\nM" } });
    expect(choice).toMatch(/<label[^>]*for="options"[^>]*>Options<\/label>/);
    expect(choice).toMatch(/<textarea[^>]*id="options"[^>]*>\s*S\nM<\/textarea>/);
  });

  it("has a labelled required checkbox, checked from the saved value", () => {
    expect(render()).toMatch(/<input(?![^>]*checked)[^>]*id="required"[^>]*type="checkbox"/);
    const required = render({ initialValues: { label: "x", fieldType: "text", required: true, options: "" } });
    expect(required).toMatch(/<input[^>]*id="required"[^>]*checked=""/);
    expect(required).toMatch(/<label[^>]*for="required"/);
  });

  it("disables locked types and explains why", () => {
    const html = render({
      fieldId: "d0000000-0000-4000-8000-000000000013",
      initialValues: { label: "Diploma copy", fieldType: "file", required: false, options: "" },
      disabledTypes: { types: ["text", "choice", "date"], reason: "A file field keeps its type." },
    });
    const disabled = (html.match(/<input[^>]*type="radio"[^>]*>/g) ?? []).filter((tag) => tag.includes("disabled"));
    expect(disabled).toHaveLength(3);
    expect(html).toMatch(/<fieldset[^>]*aria-describedby="fieldType-hint"/);
    expect(html).toContain("A file field keeps its type.");
    expect(html).toContain("Save changes");
  });

  it("uses 44 px tall controls on phones", () => {
    const html = render();
    const label = (html.match(/<input[^>]*>/g) ?? []).find((tag) => tag.includes('id="label"'));
    expect(label).toMatch(/class="[^"]*\bh-11\b/);
    const submit = (html.match(/<button[^>]*>/g) ?? []).find((tag) => tag.includes('type="submit"'));
    expect(submit).toMatch(/\bh-11\b/);
  });
});
