import { describe, expect, it } from "vitest";

import {
  PROOF_ACCEPT,
  PROOF_MAX_BYTES,
  PROOF_TYPES,
  sniffProofType,
  submitPaymentErrorMessage,
  validateProofFile,
} from "./invoices";

/*
 * MEM-06-3: proof uploads are JPG, PNG or PDF only, up to 5 MB, judged by the file's bytes (the
 * browser's type and the file name are not trusted). The same limits are set on the
 * payment-proofs bucket and re-checked by membership.submit_payment().
 */

const bytes = (head: number[], size = 64) => {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
};

const JPG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = bytes([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
// "RIFF....WEBP"
const WEBP = bytes([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const GIF = bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

describe("proof file types", () => {
  it.each([
    ["JPG", JPG, "image/jpeg"],
    ["PNG", PNG, "image/png"],
    ["PDF", PDF, "application/pdf"],
  ] as const)("accepts a %s", (_label, file, mime) => {
    expect(sniffProofType(file)).toBe(mime);
    expect(validateProofFile({ size: file.length }, file)).toBeNull();
  });

  // Fix (MEM-06-3): WebP used to be accepted.
  it("refuses a WebP image", () => {
    expect(sniffProofType(WEBP)).toBeNull();
    expect(validateProofFile({ size: WEBP.length }, WEBP)).toBe("Upload a JPG or PNG screenshot, or a PDF.");
  });

  it.each([
    ["GIF", GIF],
    ["HTML page (whatever its name)", HTML],
  ])("refuses a %s", (_label, file) => {
    expect(validateProofFile({ size: file.length }, file)).toBe("Upload a JPG or PNG screenshot, or a PDF.");
  });

  it("only offers JPG, PNG and PDF in the file picker and the storage paths", () => {
    expect(Object.keys(PROOF_TYPES).sort()).toEqual(["application/pdf", "image/jpeg", "image/png"]);
    expect(PROOF_ACCEPT).not.toMatch(/webp/i);
  });
});

describe("proof file size", () => {
  it("accepts exactly 5 MB", () => {
    expect(validateProofFile({ size: PROOF_MAX_BYTES }, PNG)).toBeNull();
  });

  it("refuses one byte more, by the declared size or the bytes read", () => {
    expect(validateProofFile({ size: PROOF_MAX_BYTES + 1 }, PNG)).toBe("The file must be 5 MB or smaller.");
    const big = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], PROOF_MAX_BYTES + 1);
    expect(validateProofFile({ size: 10 }, big)).toBe("The file must be 5 MB or smaller.");
  });
});

describe("database refusals", () => {
  it("a proof the database refuses for its type or size is shown on the file field", () => {
    expect(submitPaymentErrorMessage({ code: "22023", hint: "invalid_proof_type" })).toEqual({
      field: "proof",
      message: "Upload a JPG or PNG screenshot, or a PDF. The file must be 5 MB or smaller.",
    });
  });

  it("a reused reference number gets a clear message on its field", () => {
    expect(submitPaymentErrorMessage({ code: "23505", hint: "reference_used" })).toEqual({
      field: "reference_no",
      message: "This reference number was already used for another payment. Check it and try again.",
    });
  });
});
