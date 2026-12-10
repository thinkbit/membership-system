import { describe, expect, it } from "vitest";

import {
  applicationFilePath,
  canManageCustomFields,
  CUSTOM_FIELD_LABEL_MAX_LENGTH,
  CUSTOM_FIELD_MAX_OPTIONS,
  findFieldWithLabel,
  GOVERNMENT_ID_LABEL_MESSAGE,
  isGovernmentIdLabel,
  labelMatchKey,
  OPTIONS_REQUIRED_MESSAGE,
  parseApplicationFilePath,
  parseCustomFieldInput,
  readOptions,
  sniffCustomFieldFileType,
  splitOptions,
} from "./custom-field";

const ORG = "a0000000-0000-4000-8000-000000000001";
const APP = "b0000000-0000-4000-8000-000000000002";
const FIELD = "d0000000-0000-4000-8000-000000000011";

describe("labelMatchKey", () => {
  it("lower-cases, drops punctuation and collapses spaces", () => {
    expect(labelMatchKey("  Passport   No.  ")).toBe("passport no");
    expect(labelMatchKey("PhilHealth-ID#")).toBe("philhealth id");
    expect(labelMatchKey("Course / Degree")).toBe("course degree");
  });

  it("joins spelled-out letters", () => {
    expect(labelMatchKey("T.I.N.")).toBe("tin");
    expect(labelMatchKey("S S S number")).toBe("sss number");
    expect(labelMatchKey("I.D. no.")).toBe("id no");
  });

  it("drops apostrophes and accents", () => {
    expect(labelMatchKey("Driver's License")).toBe("drivers license");
    expect(labelMatchKey("Gov’t ID")).toBe("govt id");
    expect(labelMatchKey("Número de pasaporte")).toBe("numero de pasaporte");
  });
});

describe("isGovernmentIdLabel", () => {
  it.each([
    // The examples from the task.
    "TIN",
    "SSS number",
    "Passport no.",
    "PhilHealth ID",
    // Mixed case.
    "tin",
    "Tin Number",
    "sSs NuMbEr",
    "PASSPORT NO.",
    "philhealth id",
    "pHiLhEaLtH Id",
    // Extra spaces.
    "  TIN  ",
    "SSS     number",
    "  Passport \t no. ",
    "Phil   Health   ID",
    // Punctuation.
    "T.I.N.",
    "T-I-N",
    "TIN#",
    "TIN:",
    "(TIN)",
    "Tax Identification No. (TIN)",
    "S.S.S. No.",
    "SSS/GSIS",
    "Passport #",
    "Passport-No.",
    "Phil-Health ID",
    "PhilHealth_ID",
    "Pag-IBIG MID No.",
    "Pag IBIG",
    "PagIBIG",
    // Other Philippine government IDs.
    "GSIS BP number",
    "HDMF number",
    "UMID",
    "Unified Multi-Purpose ID",
    "PhilSys Card Number",
    "National ID",
    "ePhilID",
    "PhilID",
    "Philippine Identification",
    "Driver's license",
    "Drivers License No.",
    "Driving licence",
    "LTO license",
    "PRC license number",
    "PRC ID",
    "Postal ID",
    "Voter's ID",
    "Voter certificate",
    "COMELEC registration",
    "Senior citizen ID",
    "OSCA ID",
    "PWD ID",
    "NBI clearance",
    "Police clearance",
    "Social Security Number",
    "SSN",
    "Taxpayer identification",
    "Tax ID",
    "Government-issued ID",
    "Gov't ID",
    "Valid ID",
    "Pasaporte",
    "Lisensya",
    // Spaced-out or squeezed spellings.
    "Pass port",
    "P A S S P O R T",
    "Phil Sys",
  ])("blocks %j", (label) => {
    expect(isGovernmentIdLabel(label)).toBe(true);
  });

  it.each([
    "Course / Degree",
    "Shirt size",
    "Diploma copy",
    "Bike type",
    "Emergency contact name",
    "Waiver signed on",
    "Martin",
    "Meeting preference",
    "Destination",
    "Continuing education units",
    "Latin honors",
    "Student ID number",
    "Company ID",
    "Employee number",
    "Health condition we should know about",
    "National team experience",
    "Valid until",
    "Passion project",
    "Session preference",
    "Assistance needed",
    "Postal code",
    "Province",
    "",
    "   ",
  ])("allows %j", (label) => {
    expect(isGovernmentIdLabel(label)).toBe(false);
  });
});

describe("parseCustomFieldInput", () => {
  it("accepts a text field and normalizes the label", () => {
    expect(parseCustomFieldInput({ label: "  Course   / Degree ", fieldType: "text", required: "on" })).toEqual({
      ok: true,
      data: { label: "Course / Degree", field_type: "text", required: true, options: [] },
    });
  });

  it.each(["text", "date", "file"])("keeps no options for %s fields", (fieldType) => {
    const result = parseCustomFieldInput({ label: "Field", fieldType, options: "A\nB" });
    expect(result).toEqual({ ok: true, data: { label: "Field", field_type: fieldType, required: false, options: [] } });
  });

  it("accepts a choice field with options, one per line", () => {
    const result = parseCustomFieldInput({ label: "Shirt size", fieldType: "choice", options: " S \r\n\n M\nL  " });
    expect(result).toEqual({
      ok: true,
      data: { label: "Shirt size", field_type: "choice", required: false, options: ["S", "M", "L"] },
    });
  });

  it.each([undefined, "", "  \n \n"])("refuses a choice field without options (%j)", (options) => {
    expect(parseCustomFieldInput({ label: "Shirt size", fieldType: "choice", options })).toEqual({
      ok: false,
      errors: { options: OPTIONS_REQUIRED_MESSAGE },
    });
  });

  it("refuses duplicate options in any case", () => {
    const result = parseCustomFieldInput({ label: "Size", fieldType: "choice", options: "Small\nsmall" });
    expect(result).toEqual({ ok: false, errors: { options: "Each option must be different." } });
  });

  it("refuses too many or too long options", () => {
    const many = Array.from({ length: CUSTOM_FIELD_MAX_OPTIONS + 1 }, (_, i) => `Option ${i}`).join("\n");
    expect(parseCustomFieldInput({ label: "Size", fieldType: "choice", options: many }).ok).toBe(false);
    expect(parseCustomFieldInput({ label: "Size", fieldType: "choice", options: "x".repeat(101) }).ok).toBe(false);
  });

  it.each(["TIN", "  sss   NUMBER ", "Passport no.", "PhilHealth ID"])(
    "refuses the government ID label %j with the privacy message",
    (label) => {
      expect(parseCustomFieldInput({ label, fieldType: "text" })).toEqual({
        ok: false,
        errors: { label: GOVERNMENT_ID_LABEL_MESSAGE },
      });
    },
  );

  it("says government IDs are not collected", () => {
    expect(GOVERNMENT_ID_LABEL_MESSAGE).toMatch(/government ids are not collected/i);
  });

  it("refuses a missing or too long label and an unknown type", () => {
    const result = parseCustomFieldInput({ label: "  ", fieldType: "number" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.label).toBe("Enter a label for the field.");
      expect(result.errors.fieldType).toBe("Choose a field type.");
    }
    const long = parseCustomFieldInput({ label: "x".repeat(CUSTOM_FIELD_LABEL_MAX_LENGTH + 1), fieldType: "text" });
    expect(long.ok).toBe(false);
  });

  it("treats anything but a checked checkbox as not required", () => {
    for (const required of [undefined, "", "off", "yes please", 1]) {
      const result = parseCustomFieldInput({ label: "Field", fieldType: "text", required });
      expect(result.ok && result.data.required).toBe(false);
    }
  });
});

describe("helpers", () => {
  it("lets only owners and admins manage fields", () => {
    expect(canManageCustomFields("owner")).toBe(true);
    expect(canManageCustomFields("admin")).toBe(true);
    for (const access of ["treasurer", "member", "platform_admin", null, undefined]) {
      expect(canManageCustomFields(access)).toBe(false);
    }
  });

  it("finds a label already in use, ignoring case and spaces", () => {
    const fields = [
      { id: "1", label: "Shirt size" },
      { id: "2", label: "Course" },
    ];
    expect(findFieldWithLabel(fields, "  shirt   SIZE ", null)?.id).toBe("1");
    expect(findFieldWithLabel(fields, "shirt size", "1")).toBeUndefined();
  });

  it("splits and reads options", () => {
    expect(splitOptions("a\n\n b  c \r\nd")).toEqual(["a", "b c", "d"]);
    expect(readOptions(["a", 1, null, "b"])).toEqual(["a", "b"]);
    expect(readOptions("a")).toEqual([]);
  });
});

describe("file answers", () => {
  it("detects allowed types from the first bytes", () => {
    expect(sniffCustomFieldFileType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffCustomFieldFileType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffCustomFieldFileType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffCustomFieldFileType(new TextEncoder().encode("%PDF-1.7\n"))).toBe("application/pdf");
  });

  it("refuses other types, even with an allowed name", () => {
    expect(sniffCustomFieldFileType(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffCustomFieldFileType(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffCustomFieldFileType(new TextEncoder().encode("PK\u0003\u0004"))).toBeNull();
    expect(sniffCustomFieldFileType(new Uint8Array())).toBeNull();
  });

  it("builds and parses the storage path", () => {
    const path = applicationFilePath(ORG, APP, FIELD, "pdf");
    expect(path).toBe(`${ORG}/applications/${APP}/${FIELD}.pdf`);
    expect(parseApplicationFilePath(path)).toEqual({ orgId: ORG, applicationId: APP, fieldId: FIELD, extension: "pdf" });
  });

  it.each([
    `${ORG}/${APP}/${FIELD}.pdf`,
    `${ORG}/applications/${APP}/${FIELD}.html`,
    `${ORG}/applications/${APP}/../${FIELD}.pdf`,
    `${ORG}/applications/${APP}/${FIELD}.pdf/x`,
    `/${ORG}/applications/${APP}/${FIELD}.pdf`,
    "not a path",
    42,
    null,
  ])("rejects %j as an application file path", (path) => {
    expect(parseApplicationFilePath(path)).toBeNull();
  });
});
