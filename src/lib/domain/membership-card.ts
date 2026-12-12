import qrcode from "qrcode-generator";
import { z } from "zod";

import { formatMemberDate } from "./member-list";
import type { MemberStatus } from "./member-status";
import { BRAND_HEX } from "@/config/brand";

import { isHexColor, readableTextColor } from "./organization-settings";

/**
 * Digital membership card and public verify page (MEM-08-2). Pure functions only.
 *
 * The card is drawn as one SVG. The card page shows that SVG as an image and the download button
 * turns the very same SVG into a PNG in the browser, so the download always matches the screen.
 * The SVG is a standalone picture (no CSS, web fonts or external files), so its colours are hex
 * values rather than Tailwind tokens; the default brand colour is BRAND_HEX (= --brand in globals.css).
 */

export const DEFAULT_BRAND_COLOR = BRAND_HEX;
export const CARD_WIDTH = 856;
export const CARD_HEIGHT = 540;
/** PNG export scale (1712 x 1080 px). */
export const CARD_PNG_SCALE = 2;

// ---------------------------------------------------------------------------------------------
// Who gets a card
// ---------------------------------------------------------------------------------------------

export type CardAvailability =
  | { kind: "card" }
  | { kind: "message"; reason: "pending_payment" | "applied" | "no_number" | "ended"; title: string; description: string };

/**
 * Members who are (or were recently) members have a card: active, grace, lapsed and suspended.
 * A lapsed or suspended card still works: its QR code shows "Lapsed" on the verify page.
 * Everyone else sees a message instead of a card.
 */
export function cardAvailability(status: MemberStatus, memberNo: string | null): CardAvailability {
  switch (status) {
    case "pending_payment":
      return {
        kind: "message",
        reason: "pending_payment",
        title: "Your card is on its way",
        description: "Your membership card will appear here once your first payment is confirmed by the club.",
      };
    case "applied":
      return {
        kind: "message",
        reason: "applied",
        title: "Your application is being reviewed",
        description: "You will get a membership card once the club approves your application and your payment is confirmed.",
      };
    case "rejected":
    case "archived":
      return {
        kind: "message",
        reason: "ended",
        title: "No membership card",
        description: "This membership is no longer active, so there is no card for it. Contact the club if you think this is a mistake.",
      };
    default:
      if (!memberNo) {
        return {
          kind: "message",
          reason: "no_number",
          title: "Member number not assigned yet",
          description: "Your card will appear here once the club assigns your member number.",
        };
      }
      return { kind: "card" };
  }
}

// ---------------------------------------------------------------------------------------------
// Verify page
// ---------------------------------------------------------------------------------------------

/** Member numbers in URLs: letters, digits, dot, dash, underscore (e.g. SAA-00001). */
export const memberNumberSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/);

export function isValidMemberNumber(value: unknown): value is string {
  return memberNumberSchema.safeParse(value).success;
}

/** /o/<slug>/verify/<member no>, the page the card's QR code opens. */
export function verifyPath(orgSlug: string, memberNo: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/verify/${encodeURIComponent(memberNo)}`;
}

export function verifyUrl(siteUrl: string, orgSlug: string, memberNo: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${verifyPath(orgSlug, memberNo)}`;
}

export type VerifyStanding = "active" | "lapsed";

export const VERIFY_STANDING_LABELS: Readonly<Record<VerifyStanding, string>> = {
  active: "Active",
  lapsed: "Lapsed",
};

/** One plain sentence under the status on the verify page (MEM-08-4). */
export const VERIFY_STANDING_DESCRIPTIONS: Readonly<Record<VerifyStanding, string>> = {
  active: "This membership is in good standing.",
  lapsed: "This membership is not in good standing right now.",
};

/**
 * The standing the verify page shows for a member status: Active for active and grace (in good
 * standing), Lapsed for every other status. Same rule as the CASE in membership.verify_member();
 * which members can be looked up at all is decided there (cardAvailability() on this side).
 */
export function verifyStanding(status: MemberStatus): VerifyStanding {
  return status === "active" || status === "grace" ? "active" : "lapsed";
}

/** What the public verify page may show: name, level and Active or Lapsed. Nothing else. */
export type VerifiedMember = { name: string; levelName: string; standing: VerifyStanding };

/** Keeps only the three public fields of a verify_member() row; null for anything unexpected. */
export function toVerifiedMember(row: unknown): VerifiedMember | null {
  const parsed = z
    .object({
      full_name: z.string().min(1),
      level_name: z.string().min(1),
      standing: z.enum(["active", "lapsed"]),
    })
    .safeParse(row);
  if (!parsed.success) return null;
  return { name: parsed.data.full_name, levelName: parsed.data.level_name, standing: parsed.data.standing };
}

// ---------------------------------------------------------------------------------------------
// QR code
// ---------------------------------------------------------------------------------------------

/** QR modules (true = dark) for `text`, error correction M, smallest version that fits. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}

/** One SVG path drawing every run of dark modules in a row, in module units (1 module = 1 unit). */
export function qrPath(matrix: readonly (readonly boolean[])[]): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x += 1;
      const run = x - start;
      parts.push(`M${start} ${y}h${run}v1h-${run}z`);
    }
  });
  return parts.join("");
}

// ---------------------------------------------------------------------------------------------
// Card SVG
// ---------------------------------------------------------------------------------------------

export type CardData = {
  orgName: string;
  /** #RRGGBB or null for the default brand colour. */
  orgColor: string | null;
  /** data: URI of the org logo (jpg/png/webp) or null. External URLs are not allowed. */
  logoDataUri: string | null;
  memberName: string;
  memberNo: string;
  levelName: string;
  /** "YYYY-MM-DD" or null (no end date). */
  expiresOn: string | null;
  status: MemberStatus;
  /** Absolute verify URL encoded in the QR code. */
  verifyUrl: string;
};

const FONT = "Arial, Helvetica, sans-serif";
const INK = "#111827";
const MUTED = "#6b7280";
/** Field labels (MEMBER, LEVEL, ...): MUTED on white is 4.8:1. */
const LABEL_SIZE = 20;
const LABEL_ATTRS = `fill="${MUTED}" letter-spacing="1"`;
const LOGO_DATA_URI = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

/** Escapes text for SVG/XML and drops control characters, which XML does not allow. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Cuts text to `max` characters (by code point) with an ellipsis. */
export function truncate(value: string, max: number): string {
  const chars = Array.from(value.trim().replace(/\s+/g, " "));
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** Font size that keeps `text` on one line: full size up to `fitChars`, smaller after, never below `min`. */
export function fitFontSize(text: string, size: number, fitChars: number, min: number): number {
  const length = Array.from(text).length;
  if (length <= fitChars) return size;
  return Math.max(min, Math.floor((size * fitChars) / length));
}

function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => Array.from(w)[0]!.toUpperCase()).join("") || "?";
}

function text(x: number, y: number, size: number, value: string, attrs = ""): string {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" ${attrs}>${escapeXml(value)}</text>`;
}

/** The whole card as a standalone SVG document. Every text value is escaped. */
export function buildCardSvg(card: CardData): string {
  const brand = card.orgColor && isHexColor(card.orgColor) ? card.orgColor.toLowerCase() : DEFAULT_BRAND_COLOR;
  const onBrand = readableTextColor(brand);
  const orgName = truncate(card.orgName, 48);
  const memberName = truncate(card.memberName, 34);
  const levelName = truncate(card.levelName, 34);
  const memberNo = truncate(card.memberNo, 22);
  const expires = card.expiresOn ? formatMemberDate(card.expiresOn) : "No end date";
  const logo = card.logoDataUri && LOGO_DATA_URI.test(card.logoDataUri) ? card.logoDataUri : null;

  const matrix = qrMatrix(card.verifyUrl);
  const qrBox = 220;
  const qrX = 596;
  const qrY = 180;
  const quiet = 2; // modules of white around the code inside the white box (box adds more)
  const scale = (qrBox - 20) / (matrix.length + quiet * 2);
  // The card's red label agrees with what the QR code's verify page shows.
  const notInGoodStanding = verifyStanding(card.status) === "lapsed";

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`,
    `<defs><clipPath id="card"><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="32"/></clipPath></defs>`,
    `<g clip-path="url(#card)">`,
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#ffffff"/>`,
    `<rect width="${CARD_WIDTH}" height="148" fill="${brand}"/>`,
    `<rect y="${CARD_HEIGHT - 14}" width="${CARD_WIDTH}" height="14" fill="${brand}"/>`,
    // Logo (or the org's initials) on a white tile.
    `<rect x="40" y="28" width="92" height="92" rx="18" fill="#ffffff"/>`,
    logo
      ? `<image href="${logo}" x="48" y="36" width="76" height="76" preserveAspectRatio="xMidYMid meet"/>`
      : text(86, 88, 34, initialsOf(card.orgName), `font-weight="700" fill="${onBrand === "#ffffff" ? brand : INK}" text-anchor="middle"`),
    text(156, 76, fitFontSize(orgName, 34, 30, 20), orgName, `font-weight="700" fill="${onBrand}"`),
    // Full-strength colour: readableTextColor() guarantees 4.5:1 against the brand colour.
    text(156, 114, 20, "MEMBERSHIP CARD", `fill="${onBrand}" letter-spacing="2"`),
    // Member details. Shown 343 px wide on a 375 px phone (0.4x), labels are 8 px tall and no value
    // is under 7 px; the PNG is 2x, so it stays sharp when zoomed. Name and level get full-width
    // rows so long values keep a large size.
    text(40, 204, LABEL_SIZE, "MEMBER", LABEL_ATTRS),
    text(40, 250, fitFontSize(memberName, 40, 22, 26), memberName, `font-weight="700" fill="${INK}"`),
    text(40, 306, LABEL_SIZE, "MEMBER NO.", LABEL_ATTRS),
    text(40, 342, fitFontSize(memberNo, 30, 13, 18), memberNo, `font-weight="700" fill="${INK}"`),
    text(300, 306, LABEL_SIZE, "VALID UNTIL", LABEL_ATTRS),
    text(300, 342, 30, expires, `font-weight="700" fill="${INK}"`),
    notInGoodStanding
      ? text(300, 376, 22, card.status === "suspended" ? "SUSPENDED" : "LAPSED", `font-weight="700" fill="#b91c1c" letter-spacing="2"`)
      : "",
    text(40, 420, LABEL_SIZE, "LEVEL", LABEL_ATTRS),
    text(40, 458, fitFontSize(levelName, 30, 26, 22), levelName, `font-weight="700" fill="${INK}"`),
    // QR code to the verify page.
    `<rect x="${qrX}" y="${qrY}" width="${qrBox}" height="${qrBox}" rx="12" fill="#ffffff" stroke="#e5e7eb" stroke-width="2"/>`,
    `<path d="${qrPath(matrix)}" fill="${INK}" shape-rendering="crispEdges" transform="translate(${qrX + 10 + quiet * scale} ${qrY + 10 + quiet * scale}) scale(${scale})"/>`,
    text(qrX + qrBox / 2, qrY + qrBox + 34, LABEL_SIZE, "Scan to verify", `fill="${MUTED}" text-anchor="middle"`),
    `</g>`,
    `<rect x="1" y="1" width="${CARD_WIDTH - 2}" height="${CARD_HEIGHT - 2}" rx="31" fill="none" stroke="#e5e7eb" stroke-width="2"/>`,
    `</svg>`,
  ];
  return parts.filter(Boolean).join("");
}

/**
 * Text alternative for the card image: every value printed on the card, plus where its QR code
 * leads, so screen reader users get the same information (MEM-08-4).
 */
export function cardAltText(card: {
  orgName: string;
  memberName: string;
  memberNo: string;
  levelName: string;
  expiresOn: string | null;
  statusLabel: string;
  verifyUrl: string;
}): string {
  const expires = card.expiresOn ? formatMemberDate(card.expiresOn) : "no end date";
  return (
    `Membership card of ${card.orgName} for ${card.memberName}: member number ${card.memberNo}, ` +
    `${card.levelName} level, valid until ${expires}, status ${card.statusLabel}. ` +
    `QR code linking to the verify page ${card.verifyUrl}`
  );
}

/** data: URL of the card SVG, for <img src> on screen and for the PNG export. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** File name for the PNG download, e.g. "membership-card-SAA-00001.png". */
export function cardFileName(memberNo: string): string {
  const safe = memberNo.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "member";
  return `membership-card-${safe}.png`;
}
