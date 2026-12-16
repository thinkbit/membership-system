/**
 * A tiny, dependency-free PDF writer for one-page documents (MEM-06-2 receipts). It draws text in
 * the standard Helvetica fonts (no font files embedded), lines and filled rectangles on an A4
 * page, and builds a valid PDF 1.4 file with a correct cross-reference table.
 *
 * Text is encoded in WinAnsiEncoding (Latin-1 plus a few typographic characters), which covers
 * Filipino names (ñ, é, ...). The peso sign (₱) is not in that encoding, so it is drawn as a "P"
 * with two horizontal bars, the way the sign is written. Characters outside the encoding become "?".
 */

export const A4 = { width: 595.28, height: 841.89 } as const;

export type FontName = "regular" | "bold";

type Op =
  | { kind: "text"; x: number; y: number; size: number; font: FontName; text: string; gray: number }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; width: number; gray: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number; gray: number };

const PESO = "₱";

// Advance widths (1/1000 em) of Helvetica and Helvetica-Bold for ASCII 32..126 (Adobe AFM).
// prettier-ignore
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// prettier-ignore
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778,
  722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// WinAnsiEncoding bytes 0x80..0x9F that differ from Latin-1.
const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94,
  "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99,
};

/** One character -> its WinAnsi byte, or "?" (0x3f) when the encoding has no such character. */
export function winAnsiByte(char: string): number {
  const extra = WIN_ANSI_EXTRA[char];
  if (extra !== undefined) return extra;
  const code = char.codePointAt(0) ?? 0x3f;
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
  return 0x3f;
}

/** Width of a string in points (the peso sign is as wide as "P"). */
export function textWidth(text: string, size: number, font: FontName = "regular"): number {
  const table = font === "bold" ? HELVETICA_BOLD : HELVETICA;
  let units = 0;
  for (const char of text) {
    const code = char === PESO ? 0x50 : winAnsiByte(char);
    units += code >= 32 && code <= 126 ? table[code - 32] : 556;
  }
  return (units * size) / 1000;
}

/** PDF literal string body for already-mapped bytes: escapes \, ( and ), octal for non-ASCII. */
function literal(bytes: number[]): string {
  let out = "";
  for (const b of bytes) {
    if (b === 0x5c || b === 0x28 || b === 0x29) out += `\\${String.fromCharCode(b)}`;
    else if (b < 0x20 || b > 0x7e) out += `\\${b.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(b);
  }
  return out;
}

const num = (n: number): string => (Math.round(n * 100) / 100).toString();

export class SimplePdf {
  private readonly ops: Op[] = [];

  constructor(private readonly title: string) {}

  /** Text with its baseline at (x, y), y measured from the bottom of the page. */
  text(x: number, y: number, text: string, options: { size?: number; font?: FontName; gray?: number } = {}): this {
    this.ops.push({
      kind: "text",
      x,
      y,
      // Line breaks would end the text; Intl dates use thin/narrow spaces WinAnsi does not have.
      text: text.replace(/[\r\n\t]+/g, " ").replace(/[\u2009\u202f]/g, " "),
      size: options.size ?? 11,
      font: options.font ?? "regular",
      gray: options.gray ?? 0,
    });
    return this;
  }

  /** Text whose right edge is at x. */
  textRight(x: number, y: number, text: string, options: { size?: number; font?: FontName; gray?: number } = {}): this {
    return this.text(x - textWidth(text, options.size ?? 11, options.font ?? "regular"), y, text, options);
  }

  line(x1: number, y1: number, x2: number, y2: number, options: { width?: number; gray?: number } = {}): this {
    this.ops.push({ kind: "line", x1, y1, x2, y2, width: options.width ?? 0.75, gray: options.gray ?? 0 });
    return this;
  }

  rect(x: number, y: number, w: number, h: number, gray = 0.95): this {
    this.ops.push({ kind: "rect", x, y, w, h, gray });
    return this;
  }

  /** The content stream (exposed for tests). */
  contentStream(): string {
    const out: string[] = [];
    for (const op of this.ops) {
      if (op.kind === "rect") {
        out.push(`${num(op.gray)} g ${num(op.x)} ${num(op.y)} ${num(op.w)} ${num(op.h)} re f 0 g`);
      } else if (op.kind === "line") {
        out.push(
          `${num(op.gray)} G ${num(op.width)} w ${num(op.x1)} ${num(op.y1)} m ${num(op.x2)} ${num(op.y2)} l S 0 G`,
        );
      } else {
        out.push(...this.textOps(op));
      }
    }
    return out.join("\n");
  }

  private textOps(op: Extract<Op, { kind: "text" }>): string[] {
    const font = op.font === "bold" ? "F2" : "F1";
    const out: string[] = [];
    let x = op.x;
    for (const [i, part] of op.text.split(PESO).entries()) {
      if (i > 0) {
        // The peso sign: "P" plus two bars across the bowl, slightly wider than the letter.
        out.push(`BT /${font} ${num(op.size)} Tf ${num(op.gray)} g ${num(x)} ${num(op.y)} Td (P) Tj ET 0 g`);
        const pWidth = textWidth("P", op.size, op.font);
        const barWidth = op.size * (op.font === "bold" ? 0.08 : 0.06);
        for (const h of [0.6, 0.47]) {
          const y = op.y + op.size * h;
          out.push(
            `${num(op.gray)} G ${num(barWidth)} w ${num(x - op.size * 0.04)} ${num(y)} m ${num(x + pWidth * 0.92)} ${num(y)} l S 0 G`,
          );
        }
        x += pWidth;
      }
      if (part) {
        const bytes = [...part].map(winAnsiByte);
        out.push(`BT /${font} ${num(op.size)} Tf ${num(op.gray)} g ${num(x)} ${num(op.y)} Td (${literal(bytes)}) Tj ET 0 g`);
        x += textWidth(part, op.size, op.font);
      }
    }
    return out;
  }

  /** The finished PDF file. */
  toBytes(): Uint8Array {
    const content = this.contentStream();
    const titleBytes = [...this.title].map(winAnsiByte);
    const objects = [
      // MEM-06-4: language and title for screen readers and PDF viewers.
      "<< /Type /Catalog /Pages 2 0 R /Lang (en-PH) /ViewerPreferences << /DisplayDocTitle true >> >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(A4.width)} ${num(A4.height)}] ` +
        "/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      `<< /Title (${literal(titleBytes)}) /Producer (Membership System) >>`,
    ];

    // Everything written is ASCII (non-ASCII text bytes are octal escapes), so string length = bytes.
    let pdf = "%PDF-1.4\n%âãÏÓ\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
    return bytes;
  }
}
