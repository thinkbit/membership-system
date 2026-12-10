import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Server-side checks for the profile actions (MEM-08). The actions are public POST endpoints, so
 * these tests call them the way a crafted request would: bad phone numbers, fake image files,
 * extra form fields that try to pick the storage folder, and signed-out callers. Supabase and the
 * session are replaced with fakes that record every write and upload.
 */

const USER_ID = "b0000000-0000-4000-8000-000000000005";
const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000005";
const OTHER_ORG = "a0000000-0000-4000-8000-000000000002";
const OTHER_MEMBER = "e0000000-0000-4000-8000-000000000006";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => {
    if (!session.signedIn) nav.redirect("/login");
    return { id: "b0000000-0000-4000-8000-000000000005", email: "ana@example.com", name: "Ana", avatarUrl: null, role: "member" };
  }),
}));

type DbError = { code: string; message: string };
type Update = { table: string; values: Record<string, unknown>; filters: [string, unknown][] };

const db = vi.hoisted(() => ({
  profile: { photo_path: null as string | null },
  member: null as { id: string; org_id: string } | null,
  updates: [] as Update[],
  selects: [] as { table: string; filters: [string, unknown][] }[],
  uploads: [] as { bucket: string; path: string; contentType?: string }[],
  removed: [] as { bucket: string; paths: string[] }[],
  updateError: null as DbError | null,
  uploadError: null as DbError | null,
}));

function fakeClient() {
  return {
    from(table: string) {
      const state = { op: "select" as "select" | "update", values: {} as Record<string, unknown>, filters: [] as [string, unknown][] };
      const builder = {
        select() {
          return builder;
        },
        update(values: Record<string, unknown>) {
          state.op = "update";
          state.values = values;
          return builder;
        },
        eq(column: string, value: unknown) {
          state.filters.push([column, value]);
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        async maybeSingle() {
          if (state.op === "update") {
            db.updates.push({ table, values: state.values, filters: state.filters });
            if (db.updateError) return { data: null, error: db.updateError };
            return { data: { id: USER_ID }, error: null };
          }
          db.selects.push({ table, filters: state.filters });
          if (table === "profiles") return { data: db.profile, error: null };
          if (table === "members") return { data: db.member, error: null };
          return { data: null, error: null };
        },
      };
      return builder;
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(path: string, _body: unknown, options?: { contentType?: string }) {
            db.uploads.push({ bucket, path, contentType: options?.contentType });
            return { data: db.uploadError ? null : { path }, error: db.uploadError };
          },
          async remove(paths: string[]) {
            db.removed.push({ bucket, paths });
            return { data: [], error: null };
          },
        };
      },
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { updateProfile, updateProfilePhoto } = await import("./actions");

function form(fields: Record<string, string | File>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.append(key, value);
  return fd;
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

beforeEach(() => {
  session.signedIn = true;
  db.profile = { photo_path: null };
  db.member = { id: MEMBER, org_id: ORG };
  db.updates = [];
  db.selects = [];
  db.uploads = [];
  db.removed = [];
  db.updateError = null;
  db.uploadError = null;
});

describe("updateProfile", () => {
  it("saves the trimmed name and phone on the caller's own profile only", async () => {
    const result = await updateProfile(
      {},
      form({ display_name: "  Ana Sample ", phone: "0917 123 4567", id: "someone-else", email: "x@example.com" }),
    );
    expect(result).toEqual({ saved: true, values: { display_name: "Ana Sample", phone: "0917 123 4567" } });
    expect(db.updates).toEqual([
      { table: "profiles", values: { display_name: "Ana Sample", phone: "0917 123 4567" }, filters: [["id", USER_ID]] },
    ]);
  });

  it("rejects a phone like 'abc' without writing", async () => {
    const result = await updateProfile({}, form({ display_name: "Ana", phone: "abc" }));
    expect(result.errors?.phone).toMatch(/phone number/);
    expect(result.values).toEqual({ display_name: "Ana", phone: "abc" });
    expect(db.updates).toHaveLength(0);
  });

  it("rejects an empty name without writing", async () => {
    const result = await updateProfile({}, form({ display_name: "  ", phone: "" }));
    expect(result.errors?.display_name).toBe("Enter your name.");
    expect(db.updates).toHaveLength(0);
  });

  it("clears the phone when it is left empty", async () => {
    await updateProfile({}, form({ display_name: "Ana", phone: "" }));
    expect(db.updates[0].values).toEqual({ display_name: "Ana", phone: null });
  });

  it("maps a database check violation to the phone field", async () => {
    db.updateError = { code: "23514", message: "profiles_phone_format" };
    const result = await updateProfile({}, form({ display_name: "Ana", phone: "0917 123 4567" }));
    expect(result.errors?.phone).toMatch(/phone number/);
  });

  it("shows a generic message on other errors", async () => {
    db.updateError = { code: "42501", message: "denied" };
    const result = await updateProfile({}, form({ display_name: "Ana", phone: "" }));
    expect(result.message).toMatch(/could not save/);
  });

  it("sends signed-out callers to /login before reading the form", async () => {
    session.signedIn = false;
    await expect(updateProfile({}, form({ display_name: "Ana", phone: "" }))).rejects.toThrow("NEXT_REDIRECT;/login");
    expect(db.updates).toHaveLength(0);
  });
});

describe("updateProfilePhoto", () => {
  it("uploads a PNG into the caller's own member folder and saves the path", async () => {
    const result = await updateProfilePhoto({}, form({ intent: "upload", photo: new File([PNG_BYTES], "me.png") }));
    expect(result).toEqual({ saved: "uploaded" });
    expect(db.uploads).toHaveLength(1);
    const [upload] = db.uploads;
    expect(upload.bucket).toBe("member-photos");
    expect(upload.contentType).toBe("image/png");
    expect(upload.path).toMatch(new RegExp(`^${ORG}/${MEMBER}/[0-9a-f-]{36}\\.png$`));
    expect(db.updates).toEqual([{ table: "profiles", values: { photo_path: upload.path }, filters: [["id", USER_ID]] }]);
    // The member folder comes from the caller's own member row.
    expect(db.selects).toContainEqual({ table: "members", filters: [["profile_id", USER_ID]] });
  });

  it("detects a JPG from its bytes even with a misleading name and type", async () => {
    const file = new File([JPG_BYTES], "photo.png", { type: "image/png" });
    await updateProfilePhoto({}, form({ intent: "upload", photo: file }));
    expect(db.uploads[0].contentType).toBe("image/jpeg");
    expect(db.uploads[0].path).toMatch(/\.jpg$/);
  });

  it("ignores form fields that try to choose another org or member folder", async () => {
    await updateProfilePhoto(
      {},
      form({ intent: "upload", photo: new File([PNG_BYTES], "me.png"), org_id: OTHER_ORG, member_id: OTHER_MEMBER, path: `${OTHER_ORG}/${OTHER_MEMBER}/x.png` }),
    );
    expect(db.uploads[0].path.startsWith(`${ORG}/${MEMBER}/`)).toBe(true);
  });

  it("rejects files that are not images, empty files and files over 2 MB", async () => {
    const text = await updateProfilePhoto({}, form({ photo: new File(["<svg onload=alert(1)>"], "x.png", { type: "image/png" }) }));
    expect(text.error).toBe("Upload a JPG, PNG or WebP image.");
    const empty = await updateProfilePhoto({}, form({ photo: new File([], "x.png") }));
    expect(empty.error).toBe("Choose a photo to upload.");
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG_BYTES);
    const tooBig = await updateProfilePhoto({}, form({ photo: new File([big], "big.png") }));
    expect(tooBig.error).toBe("The photo must be 2 MB or smaller.");
    const missing = await updateProfilePhoto({}, form({ photo: "not-a-file" }));
    expect(missing.error).toBe("Choose a photo to upload.");
    expect(db.uploads).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it("refuses an upload when no membership is linked", async () => {
    db.member = null;
    const result = await updateProfilePhoto({}, form({ photo: new File([PNG_BYTES], "me.png") }));
    expect(result.error).toMatch(/membership is linked/);
    expect(db.uploads).toHaveLength(0);
  });

  it("deletes the previous photo after the new one is saved", async () => {
    db.profile = { photo_path: `${ORG}/${MEMBER}/old.png` };
    await updateProfilePhoto({}, form({ photo: new File([PNG_BYTES], "me.png") }));
    expect(db.removed).toEqual([{ bucket: "member-photos", paths: [`${ORG}/${MEMBER}/old.png`] }]);
  });

  it("removes the uploaded file again when saving the path fails", async () => {
    db.updateError = { code: "42501", message: "photo must be uploaded to your own member folder" };
    const result = await updateProfilePhoto({}, form({ photo: new File([PNG_BYTES], "me.png") }));
    expect(result.message).toMatch(/could not save/);
    expect(db.removed).toEqual([{ bucket: "member-photos", paths: [db.uploads[0].path] }]);
  });

  it("reports a failed upload without touching the profile", async () => {
    db.uploadError = { code: "403", message: "new row violates row-level security policy" };
    const result = await updateProfilePhoto({}, form({ photo: new File([PNG_BYTES], "me.png") }));
    expect(result.message).toMatch(/could not upload/);
    expect(db.updates).toHaveLength(0);
  });

  it("removes the current photo with intent=remove", async () => {
    db.profile = { photo_path: `${ORG}/${MEMBER}/old.png` };
    const result = await updateProfilePhoto({}, form({ intent: "remove" }));
    expect(result).toEqual({ saved: "removed" });
    expect(db.updates).toEqual([{ table: "profiles", values: { photo_path: null }, filters: [["id", USER_ID]] }]);
    expect(db.removed).toEqual([{ bucket: "member-photos", paths: [`${ORG}/${MEMBER}/old.png`] }]);
  });
});
