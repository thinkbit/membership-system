import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JoinFormField } from "@/lib/domain/application";
import type { Level, PublicOrg } from "@/lib/levels";
import type { JoinFormState } from "./actions";

/*
 * Tests for the public join form server action. Server actions are public POST endpoints, so these
 * call it the way a crafted request would: missing fields, levels that are archived or belong to
 * another org, an unknown slug. Supabase and the data loaders are fakes that record every insert.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const LEVEL_ACTIVE = "c0000000-0000-4000-8000-000000000011";
const LEVEL_ARCHIVED = "c0000000-0000-4000-8000-000000000012";
const LEVEL_IN_ORG_B = "c0000000-0000-4000-8000-000000000021";
const FIELD_COURSE = "d0000000-0000-4000-8000-000000000011";
const FIELD_DIPLOMA = "d0000000-0000-4000-8000-000000000013";
const FIELD_PHOTO = "d0000000-0000-4000-8000-000000000014";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function level(id: string, orgId: string, name: string, active = true): Level {
  return {
    id,
    org_id: orgId,
    name,
    description: null,
    dues_centavos: 120000,
    period: "year",
    approval: "review",
    max_members: null,
    active,
    sort_order: 1,
  };
}

const data = vi.hoisted(() => ({
  orgs: new Map<string, PublicOrg>(),
  levels: [] as Level[],
  fields: [] as JoinFormField[],
  loadError: false,
}));

// MEM-SEC: the rate limit has its own tests (actions.rate-limit.test.ts); here it always allows.
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true, RATE_LIMITED_MESSAGE: "Too many attempts." }));
vi.mock("@/lib/levels", () => ({
  // Like the real loader: public org fields and ACTIVE levels of that org only.
  getPublicJoinData: vi.fn(async (slug: string) => {
    if (data.loadError) throw new Error("db down");
    const org = data.orgs.get(slug);
    if (!org) return null;
    return { org, levels: data.levels.filter((l) => l.org_id === org.id && l.active) };
  }),
}));

vi.mock("@/lib/applications", () => ({
  getJoinFormFields: vi.fn(async () => data.fields),
}));

type DbError = { code: string; message: string };
const db = vi.hoisted(() => ({
  inserts: [] as { table: string; values: Record<string, unknown> }[],
  insertError: null as DbError | null,
  uploads: [] as { bucket: string; path: string; bytes: Uint8Array; options: Record<string, unknown> }[],
  uploadError: null as { name: string; message: string } | null,
  /** Order of writes, to check files are uploaded only after the application is saved. */
  events: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from(table: string) {
      return {
        async insert(values: Record<string, unknown>) {
          if (db.insertError) return { error: db.insertError };
          db.inserts.push({ table, values });
          db.events.push(`insert:${table}`);
          return { error: null };
        },
      };
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(path: string, bytes: Uint8Array, options: Record<string, unknown>) {
            db.events.push(`upload:${bucket}`);
            if (db.uploadError) return { data: null, error: db.uploadError };
            db.uploads.push({ bucket, path, bytes, options });
            return { data: { path }, error: null };
          },
        };
      },
    },
  })),
}));

const { submitApplication } = await import("./actions");

const EDITING: JoinFormState = { status: "editing" };

function form(entries: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(entries)) formData.set(key, value);
  return formData;
}

const valid = {
  name: "Juana Dela Prueba",
  email: "juana.prueba@example.com",
  levelId: LEVEL_ACTIVE,
  consent: "on",
};

beforeEach(() => {
  data.orgs = new Map([
    ["sample-alumni", { id: ORG_A, slug: "sample-alumni", name: "Sample Alumni Association", membership_year: "calendar" }],
    ["sample-cycling", { id: ORG_B, slug: "sample-cycling", name: "Sample Cycling Club", membership_year: "anniversary" }],
  ]);
  data.levels = [
    level(LEVEL_ACTIVE, ORG_A, "Regular"),
    level(LEVEL_ARCHIVED, ORG_A, "Old Level", false),
    level(LEVEL_IN_ORG_B, ORG_B, "Rider"),
  ];
  data.fields = [];
  data.loadError = false;
  db.inserts = [];
  db.insertError = null;
  db.uploads = [];
  db.uploadError = null;
  db.events = [];
});

describe("submitApplication", () => {
  it("saves one submitted application with consent and shows the confirmation", async () => {
    const state = await submitApplication("sample-alumni", EDITING, form({ ...valid, email: " Juana.Prueba@Example.com " }));

    expect(state).toEqual({
      status: "submitted",
      orgName: "Sample Alumni Association",
      levelName: "Regular",
      email: "juana.prueba@example.com",
      autoApproved: false,
      filesNotAttached: [],
    });
    expect(db.inserts).toHaveLength(1);
    const [{ table, values }] = db.inserts;
    expect(table).toBe("applications");
    expect(values).toMatchObject({
      org_id: ORG_A,
      level_id: LEVEL_ACTIVE,
      applicant_name: "Juana Dela Prueba",
      applicant_email: "juana.prueba@example.com",
      status: "submitted",
      privacy_notice_version: "2026-12-v3",
      answers: {},
    });
    expect(typeof values.consent_at).toBe("string");
    // Review fields are never set from the public form.
    for (const key of ["reviewer_id", "notes", "decided_at", "member_id", "profile_id"]) {
      expect(values).not.toHaveProperty(key);
    }
  });

  it("tells the applicant when the level approves automatically", async () => {
    data.levels = [{ ...level(LEVEL_ACTIVE, ORG_A, "Regular"), approval: "auto" }];
    const state = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(state).toMatchObject({ status: "submitted", autoApproved: true });
  });

  it.each([
    ["the name", { name: "" }, "name"],
    ["a valid email", { email: "juana@" }, "email"],
    ["the privacy notice checkbox", { consent: "" }, "consent"],
  ])("shows a field error and saves nothing without %s", async (_label, change, field) => {
    const entries: Record<string, string> = { ...valid, ...change };
    if (entries.consent === "") delete entries.consent;
    const state = await submitApplication("sample-alumni", EDITING, form(entries));

    expect(state.status).toBe("editing");
    expect(state.status === "editing" && state.errors).toHaveProperty(field);
    expect(db.inserts).toHaveLength(0);
  });

  it("keeps what was typed after a rejected submission", async () => {
    const state = await submitApplication("sample-alumni", EDITING, form({ ...valid, name: "" }));
    expect(state.status === "editing" && state.values).toMatchObject({
      email: valid.email,
      levelId: LEVEL_ACTIVE,
      consent: true,
    });
  });

  it.each([
    ["an archived level of the same org", LEVEL_ARCHIVED],
    ["another org's level", LEVEL_IN_ORG_B],
    ["a made-up level id", "c0000000-0000-4000-8000-000000000099"],
  ])("refuses %s, even when the request is edited", async (_label, levelId) => {
    const state = await submitApplication("sample-alumni", EDITING, form({ ...valid, levelId }));

    expect(state.status === "editing" && state.errors?.levelId).toMatch(/not open for applications/);
    expect(db.inserts).toHaveLength(0);
  });

  it("uses the slug's org, never an org id sent in the form", async () => {
    await submitApplication("sample-alumni", EDITING, form({ ...valid, org_id: ORG_B, status: "approved" }));
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0].values).toMatchObject({ org_id: ORG_A, status: "submitted" });
  });

  it.each([["unknown-club"], ["Not A Slug!"], [42], [null]])("saves nothing for an invalid slug: %j", async (slug) => {
    const state = await submitApplication(slug, EDITING, form(valid));
    expect(state).toMatchObject({ status: "editing", message: expect.stringMatching(/not valid/) });
    expect(db.inserts).toHaveLength(0);
  });

  it("stores required custom field answers and refuses a missing one", async () => {
    data.fields = [{ id: FIELD_COURSE, label: "Course / Degree", fieldType: "text", options: [], required: true }];

    const missing = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(missing.status === "editing" && missing.errors?.answers).toEqual({
      [FIELD_COURSE]: '"Course / Degree" is required.',
    });
    expect(db.inserts).toHaveLength(0);

    await submitApplication("sample-alumni", EDITING, form({ ...valid, [`answer:${FIELD_COURSE}`]: "BS Math", "answer:other": "x" }));
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0].values.answers).toEqual({ [FIELD_COURSE]: "BS Math" });
  });

  it("shows a level error when RLS refuses the row (level archived meanwhile)", async () => {
    db.insertError = { code: "42501", message: "new row violates row-level security policy" };
    const state = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(state.status === "editing" && state.errors?.levelId).toMatch(/not open for applications/);
  });

  it.each([
    ["AP004", /several applications from this email/],
    ["AP005", /many applications right now/],
  ])("explains the abuse limit %s and keeps what was typed", async (code, expected) => {
    db.insertError = { code, message: "limit" };
    const state = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(state).toMatchObject({ status: "editing", message: expect.stringMatching(expected), values: { email: valid.email } });
  });

  it("shows a retry message when the database fails", async () => {
    db.insertError = { code: "08006", message: "connection failure" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(state).toMatchObject({ status: "editing", message: expect.stringMatching(/try again/) });

    data.loadError = true;
    const loadState = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(loadState).toMatchObject({ status: "editing", message: expect.stringMatching(/try again/) });
  });
});

/*
 * MEM-04-3 security checks: every join field is validated with zod on the server, and the answer
 * never depends on whether the email already belongs to a member.
 */
describe("submitApplication: server-side validation (MEM-04-3)", () => {
  it.each([
    ["a name over 200 characters", { name: "A".repeat(201) }, "name", /at most 200 characters/],
    ["a name of only spaces", { name: "   " }, "name", /full name/],
    ["an email over 254 characters", { email: `${"a".repeat(64)}@${"b".repeat(186)}.example.com` }, "email", /254 characters/],
    ["an email without a domain", { email: "juana@" }, "email", /valid email/],
    ["an email without @", { email: "juana.example.com" }, "email", /valid email/],
    ["an email with spaces inside", { email: "juana prueba@example.com" }, "email", /valid email/],
    ["two emails", { email: "a@example.com,b@example.com" }, "email", /valid email/],
    ["a level id that is not one of this org's levels", { levelId: "not-a-level" }, "levelId", /not open/],
    ["an empty level id", { levelId: "" }, "levelId", /Choose a membership level/],
    ["a consent value other than a checked box", { consent: "no" }, "consent", /privacy notice/],
  ])("rejects %s and saves nothing", async (_label, change, field, expected) => {
    const state = await submitApplication("sample-alumni", EDITING, form({ ...valid, ...change }));
    expect(state.status).toBe("editing");
    const errors = state.status === "editing" ? (state.errors as Record<string, string> | undefined) : undefined;
    expect(errors?.[field]).toMatch(expected);
    expect(db.inserts).toHaveLength(0);
  });

  it("accepts a name of exactly 200 characters", async () => {
    await submitApplication("sample-alumni", EDITING, form({ ...valid, name: "A".repeat(200) }));
    expect(db.inserts).toHaveLength(1);
  });

  it("rejects a file sent in place of the name", async () => {
    const formData = form(valid);
    formData.set("name", new Blob(["x"]), "name.txt");
    const state = await submitApplication("sample-alumni", EDITING, formData);
    expect(state.status === "editing" && state.errors?.name).toBeTruthy();
    expect(db.inserts).toHaveLength(0);
  });

  it("refuses a call without form data", async () => {
    const state = await submitApplication("sample-alumni", EDITING, "name=x" as unknown as FormData);
    expect(state).toMatchObject({ status: "editing", message: expect.stringMatching(/not valid/) });
    expect(db.inserts).toHaveLength(0);
  });
});

describe("submitApplication: an email that already belongs to a member (MEM-04-3)", () => {
  it.each(["review", "auto"] as const)(
    "shows the same confirmation as for a new email on a %s level, without looking up members",
    async (approval) => {
      data.levels = [{ ...level(LEVEL_ACTIVE, ORG_A, "Regular"), approval }];
      // The database saves the application either way (an existing member makes auto-approve fall
      // back to the queue silently), so the action sees the same success for both emails. The fake
      // client has no select(): any lookup of members or applications would throw here.
      const existing = await submitApplication("sample-alumni", EDITING, form({ ...valid, email: "member.already@example.com" }));
      const fresh = await submitApplication("sample-alumni", EDITING, form({ ...valid, email: "brand.new@example.com" }));

      expect(existing).toEqual({ ...fresh, email: "member.already@example.com" });
      expect(existing.status).toBe("submitted");
      expect(db.inserts).toHaveLength(2);
    },
  );

  it("hides a duplicate-key error behind the generic retry message", async () => {
    db.insertError = { code: "23505", message: 'duplicate key value violates unique constraint "members_org_email_key"' };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(state).toMatchObject({ status: "editing", message: "We could not send your application. Please try again." });
    expect(JSON.stringify(state)).not.toMatch(/member|duplicate|constraint/i);
  });
});

/*
 * MEM-04-5: file fields. Files are checked before anything is saved, stored under a path the
 * server builds from the org, a server-made application id and the field id, and uploaded to the
 * private bucket only after the application row is saved.
 */
describe("submitApplication: file fields (MEM-04-5)", () => {
  const PDF = new TextEncoder().encode("%PDF-1.7\n%fake test document\n");
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  beforeEach(() => {
    data.fields = [
      { id: FIELD_DIPLOMA, label: "Diploma copy", fieldType: "file", options: [], required: true },
      { id: FIELD_PHOTO, label: "Photo", fieldType: "file", options: [], required: false },
    ];
  });

  function withFile(fieldId: string, bytes: BlobPart, name: string, type = "") {
    const formData = form(valid);
    formData.set(`answer:${fieldId}`, new File([bytes], name, { type }));
    return formData;
  }

  it("saves the path as the answer, then uploads the file privately", async () => {
    const state = await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, PDF, "my diploma.pdf", "application/pdf"));
    expect(state).toMatchObject({ status: "submitted", filesNotAttached: [] });

    const [{ values }] = db.inserts;
    expect(values.id).toMatch(UUID);
    const path = `${ORG_A}/applications/${values.id}/${FIELD_DIPLOMA}.pdf`;
    expect(values.answers).toEqual({ [FIELD_DIPLOMA]: path });
    expect(db.uploads).toEqual([
      { bucket: "custom-field-files", path, bytes: PDF, options: { contentType: "application/pdf", upsert: false } },
    ]);
    expect(db.events).toEqual(["insert:applications", "upload:custom-field-files"]);
  });

  it("takes the type from the file's bytes, not its name or browser type", async () => {
    await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, PNG, "diploma.pdf", "application/pdf"));
    expect(db.uploads[0].path).toMatch(new RegExp(`/${FIELD_DIPLOMA}\\.png$`));
    expect(db.uploads[0].options.contentType).toBe("image/png");
  });

  it("never uses the uploaded file name in the path", async () => {
    await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, PDF, "../../other-org/x.pdf"));
    expect(db.uploads[0].path).not.toContain("..");
    expect(db.uploads[0].path).not.toContain("other-org");
  });

  it.each([
    ["an HTML file named .pdf", "<html><script>alert(1)</script>", "diploma.pdf", /JPG, PNG, WebP or PDF/],
    ["a GIF", "GIF89a....", "photo.gif", /JPG, PNG, WebP or PDF/],
    ["a file over 5 MB", new Uint8Array(5 * 1024 * 1024 + 1), "big.pdf", /5 MB or smaller/],
  ])("refuses %s and saves nothing", async (_label, bytes, name, expected) => {
    const state = await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, bytes, name, "application/pdf"));
    expect(state.status === "editing" && state.errors?.answers?.[FIELD_DIPLOMA]).toMatch(expected);
    expect(db.inserts).toHaveLength(0);
    expect(db.uploads).toHaveLength(0);
  });

  it("accepts a file of exactly 5 MB", async () => {
    const bytes = new Uint8Array(5 * 1024 * 1024);
    bytes.set(PDF);
    const state = await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, bytes, "big.pdf"));
    expect(state.status).toBe("submitted");
  });

  it("requires a file for a required field and asks for chosen files again after an error", async () => {
    const missing = await submitApplication("sample-alumni", EDITING, form(valid));
    expect(missing.status === "editing" && missing.errors?.answers).toEqual({
      [FIELD_DIPLOMA]: '"Diploma copy" is required. Choose a file.',
    });

    const formData = withFile(FIELD_PHOTO, PNG, "photo.png");
    const state = await submitApplication("sample-alumni", EDITING, formData);
    expect(state.status === "editing" && state.values?.files).toEqual([FIELD_PHOTO]);
    expect(db.inserts).toHaveLength(0);
  });

  it("ignores a text value or a file sent for a field that is not a file field of this org", async () => {
    const formData = withFile(FIELD_DIPLOMA, PDF, "d.pdf");
    formData.set(`answer:${FIELD_PHOTO}`, `${ORG_A}/applications/x/${FIELD_PHOTO}.pdf`);
    formData.set("answer:d0000000-0000-4000-8000-000000000099", new File([PDF], "x.pdf"));
    await submitApplication("sample-alumni", EDITING, formData);
    expect(Object.keys(db.inserts[0].values.answers as object)).toEqual([FIELD_DIPLOMA]);
    expect(db.uploads).toHaveLength(1);
  });

  it("names the files that could not be uploaded once the application is saved", async () => {
    db.uploadError = { name: "StorageApiError", message: "boom" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, PDF, "d.pdf"));
    expect(state).toMatchObject({ status: "submitted", filesNotAttached: ["Diploma copy"] });
    expect(db.inserts).toHaveLength(1);
  });

  it("uploads nothing when the application cannot be saved", async () => {
    db.insertError = { code: "AP005", message: "limit" };
    await submitApplication("sample-alumni", EDITING, withFile(FIELD_DIPLOMA, PDF, "d.pdf"));
    expect(db.uploads).toHaveLength(0);
  });
});
