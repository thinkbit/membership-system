import { describe, expect, it } from "vitest";

import { formatPhp } from "./money";
import {
  canManageCommunications,
  canViewOutbox,
  findUnknownMergeFields,
  MERGE_FIELDS,
  MISSING_VALUE,
  parseTemplateInput,
  renderMergeFields,
  SAMPLE_MERGE_VALUES,
  unknownMergeFieldMessage,
  usedMergeFields,
} from "./email-template";

// MEM-09-1: merge fields in email templates. The same cases run in SQL
// (supabase/tests/communications_core.test.sql) against membership.render_merge_fields().

const VALUES = {
  name: "Ana Sample",
  level: "Regular",
  expiry: "31 Dec 2026",
  amount: formatPhp(150000),
  org: "Sample Alumni Association",
};

describe("renderMergeFields", () => {
  it("fills name, level, expiry and amount, with the amount as ₱1,500.00", () => {
    const result = renderMergeFields(
      "Hi {{name}}, your {{level}} membership ends on {{expiry}}. Please pay {{amount}} to {{org}}.",
      VALUES,
    );
    expect(result.text).toBe(
      "Hi Ana Sample, your Regular membership ends on 31 Dec 2026. Please pay ₱1,500.00 to Sample Alumni Association.",
    );
    expect(result.missing).toEqual([]);
  });

  it("accepts spaces inside the braces and repeats", () => {
    expect(renderMergeFields("{{ name }} / {{name}} / {{\tname }}", VALUES).text).toBe("Ana Sample / Ana Sample / Ana Sample");
  });

  it("shows a dash for missing or blank values and lists them once", () => {
    const result = renderMergeFields("Expires {{expiry}}, due {{amount}}, again {{expiry}}.", {
      ...VALUES,
      expiry: null,
      amount: "   ",
    });
    expect(result.text).toBe(`Expires ${MISSING_VALUE}, due ${MISSING_VALUE}, again ${MISSING_VALUE}.`);
    expect(result.missing).toEqual(["expiry", "amount"]);
  });

  it("treats every field as missing when no values are given", () => {
    const result = renderMergeFields("{{name}} {{level}}", {});
    expect(result.text).toBe(`${MISSING_VALUE} ${MISSING_VALUE}`);
    expect(result.missing).toEqual(["name", "level"]);
  });

  it("leaves unknown fields and plain braces as typed", () => {
    expect(renderMergeFields("TIN {{tin}}, {single} and {{{name}}}", VALUES).text).toBe(
      "TIN {{tin}}, {single} and {Ana Sample}",
    );
  });

  it("does not fill a value that itself looks like a merge field (one pass)", () => {
    expect(renderMergeFields("{{name}} on {{level}}", { ...VALUES, name: "{{level}}" }).text).toBe("{{level}} on Regular");
  });

  it("keeps HTML as plain text (rendering never builds markup)", () => {
    const result = renderMergeFields("<b>Hello</b> {{name}}", { ...VALUES, name: "<script>alert(1)</script>" });
    expect(result.text).toBe("<b>Hello</b> <script>alert(1)</script>");
  });

  it("keeps text without merge fields unchanged", () => {
    expect(renderMergeFields("Line 1\nLine 2", VALUES)).toEqual({ text: "Line 1\nLine 2", missing: [] });
  });

  it("has an example for every merge field", () => {
    for (const field of MERGE_FIELDS) expect(SAMPLE_MERGE_VALUES[field]).toBeTruthy();
  });
});

describe("findUnknownMergeFields", () => {
  it("finds fields that are not merge fields, once each, in order", () => {
    expect(findUnknownMergeFields("{{tin}} {{name}} {{ Name }} {{tin}} {{}}")).toEqual(["tin", "Name", ""]);
  });

  it("returns nothing when every field is known", () => {
    expect(findUnknownMergeFields("{{name}} {{level}} {{expiry}} {{amount}} {{org}} {not a field}")).toEqual([]);
  });

  it("lists used merge fields", () => {
    expect(usedMergeFields("{{amount}} {{name}} {{amount}} {{tin}}")).toEqual(["amount", "name"]);
  });

  it("explains the problem and the allowed fields", () => {
    expect(unknownMergeFieldMessage(["tin"])).toBe(
      "Unknown merge field {{tin}}. Use only {{name}}, {{level}}, {{expiry}}, {{amount}} and {{org}}.",
    );
    expect(unknownMergeFieldMessage(["tin", "sss"])).toMatch(/^Unknown merge fields \{\{tin\}\}, \{\{sss\}\}\./);
  });
});

describe("parseTemplateInput", () => {
  const valid = { name: " Welcome ", subject: " Welcome, {{name}} ", body: "Hi {{name}},\r\nWelcome to {{org}}." };

  it("trims and keeps a valid template, with \\n line endings", () => {
    expect(parseTemplateInput(valid)).toEqual({
      ok: true,
      data: { name: "Welcome", subject: "Welcome, {{name}}", body: "Hi {{name}},\nWelcome to {{org}}." },
    });
  });

  it("refuses an unknown merge field such as TIN, with a message", () => {
    const result = parseTemplateInput({ ...valid, body: "Your TIN is {{tin}}." });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.body).toContain("Unknown merge field {{tin}}");
  });

  it("checks the subject for unknown fields too", () => {
    const result = parseTemplateInput({ ...valid, subject: "{{tax_id}}" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.subject).toContain("{{tax_id}}");
  });

  it("requires a name, subject and body", () => {
    const result = parseTemplateInput({ name: " ", subject: "", body: "\n" });
    expect(result).toEqual({
      ok: false,
      errors: { name: "Enter a name for the template.", subject: "Enter a subject.", body: "Enter the email text." },
    });
  });

  it("refuses non-string input, long values and a subject on two lines", () => {
    expect(parseTemplateInput({ name: 5, subject: ["x"], body: null }).ok).toBe(false);
    const long = parseTemplateInput({ ...valid, name: "x".repeat(101), subject: "a\nb" });
    expect(long.ok).toBe(false);
    if (!long.ok) {
      expect(long.errors.name).toBe("Use at most 100 characters.");
      expect(long.errors.subject).toBe("The subject must be one line.");
    }
  });
});

describe("roles", () => {
  it("lets owners and admins manage communications", () => {
    expect(canManageCommunications("owner")).toBe(true);
    expect(canManageCommunications("admin")).toBe(true);
    for (const access of ["treasurer", "member", "platform_admin", null, undefined]) {
      expect(canManageCommunications(access)).toBe(false);
    }
  });

  it("shows the outbox to owners, admins and platform admins only", () => {
    expect(canViewOutbox("owner")).toBe(true);
    expect(canViewOutbox("admin")).toBe(true);
    expect(canViewOutbox("platform_admin")).toBe(true);
    expect(canViewOutbox("treasurer")).toBe(false);
    expect(canViewOutbox("member")).toBe(false);
    expect(canViewOutbox(null)).toBe(false);
  });
});
