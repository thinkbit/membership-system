import { describe, expect, it } from "vitest";

import {
  currentChoices,
  customFieldKey,
  describeDirectoryResults,
  directoryFieldOptions,
  directoryQueryString,
  hasDirectoryFilters,
  isDirectoryFieldKey,
  parseDirectoryChoices,
  parseDirectoryPage,
  parseDirectoryQuery,
} from "./member-directory";

const COURSE = "d0000000-0000-4000-8000-000000000011";
const SHIRT = "d0000000-0000-4000-8000-000000000012";
const DIPLOMA = "d0000000-0000-4000-8000-000000000013";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

const CUSTOM = [
  { id: COURSE, label: "Course / Degree", fieldType: "text", showInDirectory: true },
  { id: SHIRT, label: "Shirt size", fieldType: "choice", showInDirectory: false },
  { id: DIPLOMA, label: "Diploma copy", fieldType: "file", showInDirectory: true },
];

describe("directory field options", () => {
  const options = directoryFieldOptions(CUSTOM);

  it("offers the standard fields, then custom fields the org shows, never file fields", () => {
    expect(options.map((o) => o.key)).toEqual([
      "level",
      "batch",
      "member_no",
      "member_since",
      "email",
      "phone",
      `custom:${COURSE}`,
    ]);
  });

  it("marks email and phone as members-only", () => {
    expect(options.filter((o) => o.membersOnly).map((o) => o.key)).toEqual(["email", "phone"]);
  });

  it("matches the database's key check", () => {
    expect(isDirectoryFieldKey("level")).toBe(true);
    expect(isDirectoryFieldKey(customFieldKey(COURSE))).toBe(true);
    expect(isDirectoryFieldKey("custom:not-a-uuid")).toBe(false);
    expect(isDirectoryFieldKey("password")).toBe(false);
    expect(isDirectoryFieldKey(`custom:${COURSE.toUpperCase()}`)).toBe(false);
    expect(isDirectoryFieldKey(1)).toBe(false);
  });

  it("keeps only stored choices that are still offered, in option order", () => {
    expect(currentChoices([`custom:${SHIRT}`, "email", "level", "bogus"], options)).toEqual(["level", "email"]);
  });
});

describe("parseDirectoryChoices", () => {
  const options = directoryFieldOptions(CUSTOM);

  it("reads the opt-in checkbox and orders and de-duplicates the fields", () => {
    expect(parseDirectoryChoices({ optIn: "on", fields: ["email", "level", "email"] }, options)).toEqual({
      ok: true,
      data: { optIn: true, fields: ["level", "email"] },
    });
  });

  it("treats a missing checkbox as opted out but keeps the field choices", () => {
    expect(parseDirectoryChoices({ optIn: null, fields: ["batch"] }, options)).toEqual({
      ok: true,
      data: { optIn: false, fields: ["batch"] },
    });
  });

  it.each([
    ["an unknown key", "password"],
    ["a custom field the org does not show", `custom:${SHIRT}`],
    ["a file field", `custom:${DIPLOMA}`],
    ["another org's field", "custom:d0000000-0000-4000-8000-000000000099"],
    ["a File upload instead of text", new Blob(["x"])],
  ])("refuses %s", (_label, field) => {
    expect(parseDirectoryChoices({ optIn: "on", fields: [field] }, options).ok).toBe(false);
  });

  it("refuses an oversized list", () => {
    expect(parseDirectoryChoices({ optIn: "on", fields: Array(50).fill("level") }, options).ok).toBe(false);
  });
});

describe("parseDirectoryQuery", () => {
  it("reads search, level, batch and page", () => {
    expect(parseDirectoryQuery({ q: "  Ana   Sample ", level: LEVEL.toUpperCase(), batch: " 2010 ", page: "3" })).toEqual({
      search: "Ana Sample",
      levelId: LEVEL,
      batch: "2010",
      page: 3,
    });
  });

  it("falls back to no filter and page 1 for anything malformed", () => {
    expect(parseDirectoryQuery({ q: ["a", "b"], level: "not-a-uuid", batch: undefined, page: "-2" })).toEqual({
      search: "a",
      levelId: null,
      batch: "",
      page: 1,
    });
    expect(parseDirectoryQuery({ page: "1.5" }).page).toBe(1);
    expect(parseDirectoryQuery({ page: "99999" }).page).toBe(1000);
  });

  it("strips control characters and caps the length", () => {
    expect(parseDirectoryQuery({ q: "a\u0000b\nc" }).search).toBe("a b c");
    expect(parseDirectoryQuery({ q: "x".repeat(300) }).search).toHaveLength(100);
    expect(parseDirectoryQuery({ batch: "9".repeat(300) }).batch).toHaveLength(50);
  });

  it("builds links that keep the search and filters", () => {
    const query = parseDirectoryQuery({ q: "Ana & Ben", level: LEVEL, batch: "2010" });
    expect(hasDirectoryFilters(query)).toBe(true);
    expect(directoryQueryString(query, 2)).toBe(`?q=Ana+%26+Ben&level=${LEVEL}&batch=2010&page=2`);
    expect(directoryQueryString(parseDirectoryQuery({}))).toBe("");
    expect(hasDirectoryFilters(parseDirectoryQuery({}))).toBe(false);
  });
});

describe("parseDirectoryPage", () => {
  const json = {
    total: 30,
    page: 2,
    page_size: 24,
    entries: [
      {
        name: "Ana Sample",
        level: "Regular",
        email: "ana.sample@example.com",
        phone: "0917 000 0005",
        custom: [{ label: "Course / Degree", value: "BS Sample Science" }],
      },
      { name: "Ben Sample" },
    ],
    levels: [{ id: LEVEL, name: "Regular" }],
    batches: ["2010"],
  };

  it("maps entries and computes the page count", () => {
    const page = parseDirectoryPage(json, { includeContact: true });
    expect(page.pageCount).toBe(2);
    expect(page.entries[0]).toEqual({
      name: "Ana Sample",
      level: "Regular",
      batch: undefined,
      memberNo: undefined,
      memberSince: undefined,
      email: "ana.sample@example.com",
      phone: "0917 000 0005",
      custom: [{ label: "Course / Degree", value: "BS Sample Science" }],
    });
    expect(page.entries[1]).toMatchObject({ name: "Ben Sample", custom: [] });
  });

  it("drops email and phone for the public page even if they were returned", () => {
    const [entry] = parseDirectoryPage(json, { includeContact: false }).entries;
    expect(entry.email).toBeUndefined();
    expect(entry.phone).toBeUndefined();
  });

  it("rejects an unexpected shape", () => {
    expect(() => parseDirectoryPage({ entries: "nope" }, { includeContact: true })).toThrow();
    expect(() => parseDirectoryPage(null, { includeContact: true })).toThrow();
  });

  it("describes the results", () => {
    expect(describeDirectoryResults(parseDirectoryPage(json, { includeContact: true }))).toBe("Showing 25–26 of 30 members");
    expect(describeDirectoryResults(parseDirectoryPage({ ...json, total: 1, page: 1, entries: [json.entries[1]] }, { includeContact: true }))).toBe(
      "1 member",
    );
    expect(describeDirectoryResults(parseDirectoryPage({ ...json, total: 0, page: 1, entries: [] }, { includeContact: true }))).toBe(
      "No members found",
    );
  });
});
