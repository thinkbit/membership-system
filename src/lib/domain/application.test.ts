import { describe, expect, it } from "vitest";

import {
  answerFieldName,
  applicationInputSchema,
  CONSENT_REQUIRED_MESSAGE,
  EMAIL_INVALID_MESSAGE,
  joinFormErrorSummary,
  joinFormErrorTargets,
  LEVEL_REQUIRED_MESSAGE,
  LEVEL_UNAVAILABLE_MESSAGE,
  NAME_REQUIRED_MESSAGE,
  parseApplicationInput,
  readAnswers,
  readFiles,
  submitErrorMessage,
  toJoinFormField,
  TOO_MANY_FOR_ORG_MESSAGE,
  TOO_MANY_FROM_EMAIL_MESSAGE,
  type ApplicationContext,
  type JoinFormField,
} from "./application";

const ACTIVE_LEVEL = "c0000000-0000-4000-8000-000000000011";
const ARCHIVED_LEVEL = "c0000000-0000-4000-8000-000000000012";
const OTHER_ORG_LEVEL = "c0000000-0000-4000-8000-000000000021";

const valid = {
  name: "Juana Dela Prueba",
  email: "juana.prueba@example.com",
  levelId: ACTIVE_LEVEL,
  consent: "on",
};

const context: ApplicationContext = { levelIds: [ACTIVE_LEVEL], fields: [] };

function errorsOf(input: Parameters<typeof parseApplicationInput>[0], ctx: ApplicationContext = context) {
  const result = parseApplicationInput(input, ctx);
  return result.ok ? {} : result.errors;
}

describe("parseApplicationInput: required fields", () => {
  it("accepts a complete submission and returns the row to write", () => {
    expect(parseApplicationInput(valid, context)).toEqual({
      ok: true,
      data: {
        applicant_name: "Juana Dela Prueba",
        applicant_email: "juana.prueba@example.com",
        level_id: ACTIVE_LEVEL,
        answers: {},
      },
      files: [],
    });
  });

  it("reports every missing field at once, so nothing is saved", () => {
    expect(errorsOf({})).toEqual({
      name: NAME_REQUIRED_MESSAGE,
      email: EMAIL_INVALID_MESSAGE,
      levelId: LEVEL_REQUIRED_MESSAGE,
      consent: CONSENT_REQUIRED_MESSAGE,
    });
  });

  it.each(["", "   ", "\n\t"])("requires a name: %j", (name) => {
    expect(errorsOf({ ...valid, name })).toEqual({ name: NAME_REQUIRED_MESSAGE });
  });

  it("trims the name and collapses inner whitespace", () => {
    const result = parseApplicationInput({ ...valid, name: "  Juana \n  Dela\tPrueba " }, context);
    expect(result.ok && result.data.applicant_name).toBe("Juana Dela Prueba");
  });

  it("limits the name to 200 characters, like the DB check", () => {
    expect(parseApplicationInput({ ...valid, name: "a".repeat(200) }, context).ok).toBe(true);
    expect(errorsOf({ ...valid, name: "a".repeat(201) })).toHaveProperty("name");
  });

  it.each(["", "juana", "juana@", "@example.com", "juana@example", "juana prueba@example.com", "a@b@example.com"])(
    "rejects the email %j",
    (email) => {
      expect(errorsOf({ ...valid, email })).toEqual({ email: EMAIL_INVALID_MESSAGE });
    },
  );

  it("trims and lowercases the email", () => {
    const result = parseApplicationInput({ ...valid, email: "  Juana.Prueba@Example.COM " }, context);
    expect(result.ok && result.data.applicant_email).toBe("juana.prueba@example.com");
  });

  it("rejects an email longer than 254 characters", () => {
    expect(errorsOf({ ...valid, email: `${"a".repeat(250)}@example.com` })).toHaveProperty("email");
  });

  it.each([undefined, "", "off", "false", "0", true, 1])("requires the privacy notice to be accepted: %j", (consent) => {
    expect(errorsOf({ ...valid, consent })).toEqual({ consent: CONSENT_REQUIRED_MESSAGE });
  });

  it.each([[123], [null], [["Juana"]], [{ toString: () => "Juana" }]])("rejects values that are not text: %j", (value) => {
    expect(errorsOf({ ...valid, name: value, email: value, levelId: value })).toEqual({
      name: NAME_REQUIRED_MESSAGE,
      email: EMAIL_INVALID_MESSAGE,
      levelId: LEVEL_REQUIRED_MESSAGE,
    });
  });
});

describe("parseApplicationInput: level", () => {
  it("requires a level", () => {
    expect(errorsOf({ ...valid, levelId: "" })).toEqual({ levelId: LEVEL_REQUIRED_MESSAGE });
  });

  it.each([
    ["an archived level", ARCHIVED_LEVEL],
    ["another org's level", OTHER_ORG_LEVEL],
    ["a made-up id", "not-a-level"],
  ])("refuses %s, even when the request is edited", (_label, levelId) => {
    expect(errorsOf({ ...valid, levelId })).toEqual({ levelId: LEVEL_UNAVAILABLE_MESSAGE });
  });

  it("refuses every level when the org has no open level", () => {
    expect(errorsOf(valid, { levelIds: [], fields: [] })).toEqual({ levelId: LEVEL_UNAVAILABLE_MESSAGE });
  });
});

describe("parseApplicationInput: custom field answers", () => {
  const course: JoinFormField = { id: "f-course", label: "Course / Degree", fieldType: "text", options: [], required: true };
  const shirt: JoinFormField = { id: "f-shirt", label: "Shirt size", fieldType: "choice", options: ["S", "M", "L"], required: false };
  const waiver: JoinFormField = { id: "f-waiver", label: "Waiver signed on", fieldType: "date", options: [], required: true };
  const ctx = { levelIds: [ACTIVE_LEVEL], fields: [course, shirt, waiver] };

  it("keeps valid answers keyed by field id and drops empty optional ones", () => {
    const result = parseApplicationInput(
      { ...valid, answers: { "f-course": "  BS Computer Science ", "f-shirt": "", "f-waiver": "2026-12-01" } },
      ctx,
    );
    expect(result.ok && result.data.answers).toEqual({ "f-course": "BS Computer Science", "f-waiver": "2026-12-01" });
  });

  it("requires required fields", () => {
    expect(errorsOf(valid, ctx)).toEqual({
      answers: { "f-course": '"Course / Degree" is required.', "f-waiver": '"Waiver signed on" is required.' },
    });
  });

  it("ignores answers for fields that are not on this org's form", () => {
    const result = parseApplicationInput(
      { ...valid, answers: { "f-course": "BS Math", "f-waiver": "2026-01-31", "f-other": "sneaky", __proto__: "x" } },
      ctx,
    );
    expect(result.ok && result.data.answers).toEqual({ "f-course": "BS Math", "f-waiver": "2026-01-31" });
  });

  it("only accepts a listed option for a choice field", () => {
    const answers = { "f-course": "BS Math", "f-waiver": "2026-01-31", "f-shirt": "XXL" };
    expect(errorsOf({ ...valid, answers }, ctx)).toEqual({
      answers: { "f-shirt": 'Choose one of the options for "Shirt size".' },
    });
  });

  it.each(["2026-02-30", "2026-13-01", "01/02/2026", "2026-1-1", "1800-01-01", "tomorrow"])(
    "rejects the date %j",
    (date) => {
      expect(errorsOf({ ...valid, answers: { "f-course": "BS Math", "f-waiver": date } }, ctx)).toEqual({
        answers: { "f-waiver": 'Enter a valid date for "Waiver signed on".' },
      });
    },
  );

  it("limits text answers to 500 characters", () => {
    const answers = { "f-course": "a".repeat(501), "f-waiver": "2026-01-31" };
    expect(errorsOf({ ...valid, answers }, ctx)).toHaveProperty(["answers", "f-course"]);
  });

  it("rejects an answer that is not text", () => {
    const answers = { "f-course": ["BS Math"], "f-waiver": "2026-01-31" };
    expect(errorsOf({ ...valid, answers }, ctx)).toHaveProperty(["answers", "f-course"]);
  });

  it("reports answer errors together with the other field errors", () => {
    expect(errorsOf({ ...valid, name: "" }, ctx)).toEqual({
      name: NAME_REQUIRED_MESSAGE,
      answers: { "f-course": '"Course / Degree" is required.', "f-waiver": '"Waiver signed on" is required.' },
    });
  });
});

describe("applicationInputSchema", () => {
  it("accepts the fixed fields only when all are valid", () => {
    expect(applicationInputSchema.safeParse(valid).success).toBe(true);
    expect(applicationInputSchema.safeParse({ ...valid, consent: "" }).success).toBe(false);
  });
});

describe("toJoinFormField", () => {
  it("maps text, choice and date fields and keeps only text options", () => {
    expect(
      toJoinFormField({ id: "f1", label: "Bike type", field_type: "choice", options: ["Road", 3, null, "Gravel"], required: true }),
    ).toEqual({ id: "f1", label: "Bike type", fieldType: "choice", options: ["Road", "Gravel"], required: true });
    expect(toJoinFormField({ id: "f2", label: "Notes", field_type: "text", options: null, required: false })?.options).toEqual([]);
  });

  it("maps file fields (MEM-04-5)", () => {
    expect(toJoinFormField({ id: "f3", label: "Diploma copy", field_type: "file", options: [], required: true })).toEqual({
      id: "f3",
      label: "Diploma copy",
      fieldType: "file",
      options: [],
      required: true,
    });
  });

  it.each(["TIN", "sss  NUMBER", "Passport no.", "PhilHealth ID"])(
    "never shows a field saved earlier with the government ID label %j",
    (label) => {
      expect(toJoinFormField({ id: "f4", label, field_type: "text", options: [], required: true })).toBeNull();
    },
  );

  it("skips unknown field types", () => {
    expect(toJoinFormField({ id: "f5", label: "Signature", field_type: "drawing", options: [], required: false })).toBeNull();
  });
});

describe("parseApplicationInput: file fields (MEM-04-5)", () => {
  const diploma: JoinFormField = { id: "f-diploma", label: "Diploma copy", fieldType: "file", options: [], required: true };
  const photo: JoinFormField = { id: "f-photo", label: "Photo", fieldType: "file", options: [], required: false };
  const fileContext: ApplicationContext = { levelIds: [ACTIVE_LEVEL], fields: [diploma, photo] };

  it("accepts allowed files and lists them for upload, without touching the text answers", () => {
    const result = parseApplicationInput(
      { ...valid, answers: { "f-diploma": "a/b.pdf" }, files: { "f-diploma": { size: 1024, type: "application/pdf" } } },
      fileContext,
    );
    expect(result).toEqual({
      ok: true,
      data: expect.objectContaining({ answers: {} }),
      files: [{ fieldId: "f-diploma", type: "application/pdf" }],
    });
  });

  it.each(["image/jpeg", "image/png", "image/webp", "application/pdf"] as const)("accepts %s", (type) => {
    const result = parseApplicationInput({ ...valid, files: { "f-diploma": { size: 10, type } } }, fileContext);
    expect(result.ok && result.files).toEqual([{ fieldId: "f-diploma", type }]);
  });

  it("requires a file for a required field and skips an empty optional one", () => {
    expect(errorsOf(valid, fileContext)).toEqual({ answers: { "f-diploma": '"Diploma copy" is required. Choose a file.' } });
    expect(
      errorsOf({ ...valid, files: { "f-diploma": { size: 0, type: null }, "f-photo": { size: 0, type: null } } }, fileContext),
    ).toEqual({ answers: { "f-diploma": '"Diploma copy" is required. Choose a file.' } });
  });

  it("refuses files over 5 MB", () => {
    const result = errorsOf({ ...valid, files: { "f-diploma": { size: 5 * 1024 * 1024 + 1, type: "application/pdf" } } }, fileContext);
    expect(result).toEqual({ answers: { "f-diploma": '"Diploma copy" must be 5 MB or smaller.' } });
    const atLimit = parseApplicationInput({ ...valid, files: { "f-diploma": { size: 5 * 1024 * 1024, type: "image/png" } } }, fileContext);
    expect(atLimit.ok).toBe(true);
  });

  it("refuses other file types", () => {
    expect(errorsOf({ ...valid, files: { "f-diploma": { size: 10, type: null } } }, fileContext)).toEqual({
      answers: { "f-diploma": '"Diploma copy" must be a JPG, PNG, WebP or PDF file.' },
    });
    const crafted = { size: 10, type: "text/html" } as unknown as { size: number; type: null };
    expect(errorsOf({ ...valid, files: { "f-diploma": crafted } }, fileContext).answers?.["f-diploma"]).toMatch(/JPG, PNG/);
  });

  it("ignores files for fields of another org or of another type", () => {
    const result = parseApplicationInput(
      { ...valid, files: { "f-diploma": { size: 10, type: "image/png" }, "f-other": { size: 10, type: "image/png" } } },
      fileContext,
    );
    expect(result.ok && result.files).toEqual([{ fieldId: "f-diploma", type: "image/png" }]);
  });
});

describe("readAnswers", () => {
  it("reads answer:<id> entries and ignores everything else", () => {
    const formData = new FormData();
    formData.set("name", "Juana");
    formData.set(answerFieldName("f-course"), "BS Math");
    formData.set(answerFieldName("__proto__"), "x");
    formData.set("answer:f-file", new Blob(["x"]));
    expect(readAnswers(formData)).toEqual({ "f-course": "BS Math" });
  });
});

describe("readFiles", () => {
  it("reads answer:<id> entries that are files and ignores text", () => {
    const formData = new FormData();
    const file = new File(["%PDF-1.7"], "diploma.pdf", { type: "application/pdf" });
    formData.set(answerFieldName("f-diploma"), file);
    formData.set(answerFieldName("f-course"), "BS Math");
    formData.set(answerFieldName("__proto__"), new File(["x"], "x.pdf"));
    formData.set("logo", new File(["x"], "x.png"));
    const files = readFiles(formData);
    expect(Object.keys(files)).toEqual(["f-diploma"]);
    expect(files["f-diploma"].name).toBe("diploma.pdf");
  });
});

describe("submitErrorMessage", () => {
  it("explains the abuse limits (MEM-04-2)", () => {
    expect(submitErrorMessage("AP004")).toBe(TOO_MANY_FROM_EMAIL_MESSAGE);
    expect(submitErrorMessage("AP005")).toBe(TOO_MANY_FOR_ORG_MESSAGE);
  });

  it("returns null for other errors, which get the generic retry message", () => {
    expect(submitErrorMessage("42501")).toBeNull();
    expect(submitErrorMessage(undefined)).toBeNull();
  });
});

describe("joinFormErrorTargets (MEM-04-4: focus moves to the first error)", () => {
  it("lists invalid fields in screen order: level, name, email, custom fields, consent", () => {
    const targets = joinFormErrorTargets(
      { consent: "x", email: "x", answers: { f2: "x", f1: "x" }, levelId: "x" },
      ["f1", "f2", "f3"],
    );
    expect(targets).toEqual([{ field: "levelId" }, { field: "email" }, { answer: "f1" }, { answer: "f2" }, { field: "consent" }]);
  });

  it("ignores answer errors for fields that are not on the form, and returns nothing without errors", () => {
    expect(joinFormErrorTargets({ answers: { gone: "x" } }, ["f1"])).toEqual([]);
    expect(joinFormErrorTargets({}, ["f1"])).toEqual([]);
  });

  it("summarizes one or several errors", () => {
    expect(joinFormErrorSummary(1)).toBe("Fix the field marked below, then submit again.");
    expect(joinFormErrorSummary(3)).toBe("Fix the 3 fields marked below, then submit again.");
  });
});
