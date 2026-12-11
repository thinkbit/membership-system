import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SubmitPaymentState } from "./actions";

/*
 * Server-side checks for the member payment-proof action (MEM-06-1). The action is a public POST
 * endpoint: these send someone else's invoice, a closed invoice, fake image files and bad
 * reference numbers. Supabase and the session are fakes that record every upload and RPC.
 */

const USER_ID = "b0000000-0000-4000-8000-000000000005";
const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000005";
const INVOICE = "f0000000-0000-4000-8000-000000000001";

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

type DbError = { code: string; message: string; hint?: string };

const db = vi.hoisted(() => ({
  invoice: null as { id: string; org_id: string; member_id: string; status: string } | null,
  /** The member row matched by (org_id, id, profile_id), or null when it is not the caller's. */
  ownMember: true,
  pending: 0,
  memberFilters: [] as [string, unknown][],
  uploads: [] as { bucket: string; path: string; contentType?: string }[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as DbError | null,
}));

function fakeClient() {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          if (table === "invoices") return { data: db.invoice, error: null };
          if (table === "members") {
            db.memberFilters = filters;
            const own = filters.some(([c, v]) => c === "profile_id" && v === USER_ID) && db.ownMember;
            return { data: own ? { id: MEMBER } : null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: (v: { count: number; error: null }) => void) {
          resolve({ count: db.pending, error: null });
        },
      };
      return builder;
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(path: string, _body: unknown, opts: { contentType?: string }) {
            db.uploads.push({ bucket, path, contentType: opts.contentType });
            return { error: null };
          },
        };
      },
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcs.push({ fn, args });
      return db.rpcError ? { data: null, error: db.rpcError } : { data: { id: "p", status: "pending" }, error: null };
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { submitPaymentProof } = await import("./actions");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function form(values: Record<string, string>, file: File | null = new File([PNG], "gcash.png", { type: "image/png" })) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  if (file) fd.set("proof", file);
  return fd;
}

const valid = { invoice_id: INVOICE, method: "gcash", reference_no: "1234 5678 90123" };
const submit = (fd: FormData): Promise<SubmitPaymentState> => submitPaymentProof({}, fd);

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  db.invoice = { id: INVOICE, org_id: ORG, member_id: MEMBER, status: "open" };
  db.ownMember = true;
  db.pending = 0;
  db.uploads = [];
  db.rpcs = [];
  db.rpcError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("submitPaymentProof", () => {
  it("uploads the proof to <org>/<member>/<uuid>.png and submits a pending payment", async () => {
    const state = await submit(form(valid));
    expect(state.ok).toBe(true);
    expect(state.message).toMatch(/stays unpaid until the treasurer confirms/);
    expect(db.uploads).toHaveLength(1);
    expect(db.uploads[0].bucket).toBe("payment-proofs");
    expect(db.uploads[0].path).toMatch(new RegExp(`^${ORG}/${MEMBER}/[0-9a-f-]{36}\\.png$`));
    expect(db.uploads[0].contentType).toBe("image/png");
    expect(db.rpcs).toEqual([
      {
        fn: "submit_payment",
        args: { invoice: INVOICE, method: "gcash", reference_no: "1234567890123", proof_path: db.uploads[0].path },
      },
    ]);
  });

  it("accepts a photo sent from the phone camera input (MEM-06-4)", async () => {
    const fd = form(valid, null);
    fd.set("proof", new File([], "", { type: "application/octet-stream" }));
    fd.set("proof_camera", new File([PNG], "camera.png", { type: "image/png" }));
    const state = await submit(fd);
    expect(state.ok).toBe(true);
    expect(db.uploads).toHaveLength(1);
    expect(db.uploads[0].contentType).toBe("image/png");
  });

  it("accepts a bank transfer", async () => {
    expect((await submit(form({ ...valid, method: "bank" }))).ok).toBe(true);
  });

  it("sends signed-out callers to /login", async () => {
    session.signedIn = false;
    await expect(submit(form(valid))).rejects.toMatchObject({ url: "/login" });
    expect(db.uploads).toEqual([]);
  });

  it("refuses someone else's invoice without uploading anything", async () => {
    db.ownMember = false;
    const state = await submit(form(valid));
    expect(state).toMatchObject({ ok: false, message: "We could not find this invoice in your account." });
    expect(db.memberFilters).toContainEqual(["profile_id", USER_ID]);
    expect(db.uploads).toEqual([]);
    expect(db.rpcs).toEqual([]);
  });

  it("refuses an invoice that is not open, or that already has a pending proof", async () => {
    db.invoice = { id: INVOICE, org_id: ORG, member_id: MEMBER, status: "paid" };
    expect((await submit(form(valid))).message).toMatch(/no longer open/);
    db.invoice = { id: INVOICE, org_id: ORG, member_id: MEMBER, status: "open" };
    db.pending = 1;
    expect((await submit(form(valid))).message).toMatch(/already sent a proof/);
    expect(db.uploads).toEqual([]);
  });

  it("validates the method, reference number and file on the server", async () => {
    const state = await submit(form({ ...valid, method: "cash", reference_no: "!!" }, new File(["hello"], "x.png", { type: "image/png" })));
    expect(state.ok).toBe(false);
    expect(state.errors).toEqual({
      method: "Choose GCash or bank transfer.",
      reference_no: "Use 4 to 40 letters, digits or dashes, as shown on your receipt.",
      proof: "Upload a JPG or PNG screenshot, or a PDF.",
    });
    expect(state.values).toEqual({ method: "cash", reference_no: "!!" });
    expect(db.uploads).toEqual([]);
  });

  it("requires a proof file", async () => {
    const state = await submit(form(valid, null));
    expect(state.errors?.proof).toBe("Choose the screenshot or PDF of your payment.");
  });

  it("shows a reused reference number on its field", async () => {
    db.rpcError = { code: "23505", message: "dup", hint: "reference_used" };
    const state = await submit(form(valid));
    expect(state.errors?.reference_no).toMatch(/already used/);
  });

  // MEM-06-3: JPG, PNG or PDF only, up to 5 MB, judged by the bytes on the server.
  it("refuses a WebP screenshot, even one named .png, without uploading it", async () => {
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
    const state = await submit(form(valid, new File([webp], "gcash.png", { type: "image/png" })));
    expect(state.errors?.proof).toBe("Upload a JPG or PNG screenshot, or a PDF.");
    expect(db.uploads).toEqual([]);
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a file over 5 MB without uploading it", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    const state = await submit(form(valid, new File([big], "gcash.png", { type: "image/png" })));
    expect(state.errors?.proof).toBe("The file must be 5 MB or smaller.");
    expect(db.uploads).toEqual([]);
  });

  it.each([
    ["a JPG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), "image/jpeg", /\.jpg$/],
    ["a PDF", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]), "application/pdf", /\.pdf$/],
  ])("stores %s under its real type, whatever the browser said", async (_label, bytes, mime, ext) => {
    const state = await submit(form(valid, new File([bytes], "proof.bin", { type: "application/octet-stream" })));
    expect(state.ok).toBe(true);
    expect(db.uploads).toEqual([{ bucket: "payment-proofs", path: expect.stringMatching(ext), contentType: mime }]);
  });

  it("shows a file the database refuses for its type or size on the file field", async () => {
    db.rpcError = { code: "22023", message: "bad proof", hint: "invalid_proof_type" };
    const state = await submit(form(valid));
    expect(state.errors?.proof).toMatch(/JPG or PNG screenshot, or a PDF/);
  });

  it("never shows the database's own error text", async () => {
    db.rpcError = { code: "XX000", message: "relation membership.payments: secret internals" };
    const state = await submit(form(valid));
    expect(state.message).toBe("We could not submit your payment. Please try again.");
    expect(JSON.stringify(state)).not.toContain("internals");
  });
});
