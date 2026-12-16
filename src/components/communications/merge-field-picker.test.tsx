import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MergeFieldPicker } from "./merge-field-picker";

/* MEM-09-4: the picker is a labelled group with one plain button per merge field. */

describe("MergeFieldPicker", () => {
  it("labels the group, describes where fields go and offers every merge field as a button", () => {
    const html = renderToStaticMarkup(<MergeFieldPicker targetId="body" targetLabel="Email text" />);
    expect(html).toContain('role="group" aria-labelledby="body-merge-fields-label" aria-describedby="body-merge-fields-hint"');
    expect(html).toContain('id="body-merge-fields-label"');
    expect(html).toContain(">Insert a merge field<");
    expect(html).toContain("where the cursor is in the email text");
    const buttons = html.match(/<button[^>]*type="button"/g) ?? [];
    expect(buttons).toHaveLength(5);
    for (const token of ["{{name}}", "{{level}}", "{{expiry}}", "{{amount}}", "{{org}}"]) expect(html).toContain(token);
    expect(html).toContain("Member&#x27;s name");
  });
});
