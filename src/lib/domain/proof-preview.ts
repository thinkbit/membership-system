import { PROOF_TYPES } from "./invoices";

/*
 * Browser-side helpers for the payment proof preview (MEM-06-4). They only decide what to show
 * before sending; the server still reads the real type from the file bytes (sniffProofType()).
 */

const EXTENSIONS: Record<string, "image" | "pdf"> = { jpg: "image", jpeg: "image", png: "image", pdf: "pdf" };

/** "image" or "pdf" for an accepted proof (by its type, else its extension), null otherwise. */
export function proofPreviewKind(file: { type: string; name: string }): "image" | "pdf" | null {
  const type = file.type.toLowerCase();
  if (type in PROOF_TYPES) return type === "application/pdf" ? "pdf" : "image";
  if (type !== "" && type !== "application/octet-stream") return null;
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  return EXTENSIONS[ext] ?? null;
}

/** 950 -> "950 bytes", 2_500_000 -> "2.4 MB" (1 MB = 1,048,576 bytes, like the 5 MB limit). */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
