import { describe, expect, it } from "vitest";

import { INVOICE_STATUS_LABELS, PAYMENT_STATUS_LABELS, pickProofFile } from "./invoices";
import { formatPhp } from "./money";
import { formatFileSize, proofPreviewKind } from "./proof-preview";

/* MEM-06-4 (Dues & payments polish): plain status words, ₱ amounts, and the proof picker. */

describe("status words", () => {
  it("uses plain words for payment statuses", () => {
    expect(PAYMENT_STATUS_LABELS).toEqual({ pending: "Waiting for review", confirmed: "Confirmed", rejected: "Rejected" });
  });

  it("uses plain words for invoice statuses", () => {
    expect(INVOICE_STATUS_LABELS).toEqual({ open: "Unpaid", paid: "Paid", waived: "Waived", void: "Cancelled" });
  });
});

describe("amounts", () => {
  it.each([
    [123450, "₱1,234.50"],
    [50000, "₱500.00"],
    [5, "₱0.05"],
    [100_000_000, "₱1,000,000.00"],
  ])("%i centavos show as %s with 2 decimals", (centavos, text) => {
    expect(formatPhp(centavos)).toBe(text);
  });
});

describe("pickProofFile", () => {
  const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "proof.png", { type: "image/png" });
  const empty = () => new File([], "", { type: "application/octet-stream" });

  it("takes the main picker's file", () => {
    const fd = new FormData();
    fd.set("proof", png());
    fd.set("proof_camera", empty());
    expect(pickProofFile(fd)?.name).toBe("proof.png");
  });

  it("falls back to the camera input when the main picker is empty", () => {
    const fd = new FormData();
    fd.set("proof", empty());
    fd.set("proof_camera", new File([new Uint8Array([1])], "camera.jpg", { type: "image/jpeg" }));
    expect(pickProofFile(fd)?.name).toBe("camera.jpg");
  });

  it("returns null when nothing was chosen or a field is not a file", () => {
    const fd = new FormData();
    fd.set("proof", empty());
    expect(pickProofFile(fd)).toBeNull();
    const text = new FormData();
    text.set("proof", "not a file");
    expect(pickProofFile(text)).toBeNull();
  });
});

describe("proof preview", () => {
  it("previews JPG and PNG as images and PDF as a document", () => {
    expect(proofPreviewKind({ type: "image/jpeg", name: "IMG_0001.jpg" })).toBe("image");
    expect(proofPreviewKind({ type: "image/png", name: "screenshot.png" })).toBe("image");
    expect(proofPreviewKind({ type: "application/pdf", name: "receipt.pdf" })).toBe("pdf");
  });

  it("falls back to the extension when the browser gives no type", () => {
    expect(proofPreviewKind({ type: "", name: "PHOTO.JPEG" })).toBe("image");
    expect(proofPreviewKind({ type: "application/octet-stream", name: "bank.pdf" })).toBe("pdf");
  });

  it("refuses types the server would refuse", () => {
    expect(proofPreviewKind({ type: "image/webp", name: "a.webp" })).toBeNull();
    expect(proofPreviewKind({ type: "image/heic", name: "IMG_0002.heic" })).toBeNull();
    expect(proofPreviewKind({ type: "", name: "notes.txt" })).toBeNull();
  });

  it("formats file sizes", () => {
    expect(formatFileSize(950)).toBe("950 bytes");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });
});
