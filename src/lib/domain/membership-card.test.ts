import jsQR from "jsqr";
import { describe, expect, it } from "vitest";

import { formatMemberDate } from "./member-list";
import { MEMBER_STATUSES } from "./member-status";
import { contrastRatio, MIN_TEXT_CONTRAST } from "./organization-settings";
import {
  buildCardSvg,
  cardAltText,
  cardAvailability,
  cardFileName,
  DEFAULT_BRAND_COLOR,
  escapeXml,
  fitFontSize,
  isValidMemberNumber,
  qrMatrix,
  qrPath,
  svgDataUrl,
  toVerifiedMember,
  truncate,
  verifyPath,
  verifyStanding,
  verifyUrl,
  VERIFY_STANDING_LABELS,
  type CardData,
} from "./membership-card";

/** Renders a QR matrix to RGBA pixels (with a quiet zone) and decodes it like a phone camera would. */
function decodeQr(matrix: boolean[][]): string | null {
  const scale = 4;
  const quiet = 4;
  const size = (matrix.length + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
        }
      }
    }),
  );
  return jsQR(pixels, size, size)?.data ?? null;
}

const card: CardData = {
  orgName: "Sample Alumni Association",
  orgColor: "#0f766e",
  logoDataUri: "data:image/png;base64,iVBORw0KGgo=",
  memberName: "Ana Sample",
  memberNo: "SAA-00001",
  levelName: "Regular",
  expiresOn: "2027-06-30",
  status: "active",
  verifyUrl: "https://membership.example.com/o/sample-alumni/verify/SAA-00001",
};

describe("cardAvailability", () => {
  it("gives a card to active, grace, lapsed and suspended members with a number", () => {
    for (const status of ["active", "grace", "lapsed", "suspended"] as const) {
      expect(cardAvailability(status, "SAA-00001"), status).toEqual({ kind: "card" });
    }
  });

  it("shows a pending-payment member a message instead of a card", () => {
    const result = cardAvailability("pending_payment", "SAA-00001");
    expect(result).toMatchObject({ kind: "message", reason: "pending_payment" });
    expect(result.kind === "message" && result.description).toMatch(/first payment is confirmed/);
    expect(cardAvailability("pending_payment", null).kind).toBe("message");
  });

  it("shows a message to applicants, rejected and archived members and members without a number", () => {
    expect(cardAvailability("applied", null)).toMatchObject({ kind: "message", reason: "applied" });
    expect(cardAvailability("rejected", null)).toMatchObject({ kind: "message", reason: "ended" });
    expect(cardAvailability("archived", "SAA-00001")).toMatchObject({ kind: "message", reason: "ended" });
    expect(cardAvailability("active", null)).toMatchObject({ kind: "message", reason: "no_number" });
  });

  it("covers every status", () => {
    for (const status of MEMBER_STATUSES) expect(cardAvailability(status, "X-1").kind).toMatch(/card|message/);
  });
});

describe("verify links", () => {
  it("builds /o/<slug>/verify/<member no>", () => {
    expect(verifyPath("sample-alumni", "SAA-00001")).toBe("/o/sample-alumni/verify/SAA-00001");
    expect(verifyUrl("https://membership.example.com/", "sample-alumni", "SAA-00001")).toBe(
      "https://membership.example.com/o/sample-alumni/verify/SAA-00001",
    );
  });

  it("encodes characters that would change the path", () => {
    expect(verifyPath("sample-alumni", "A/B?c")).toBe("/o/sample-alumni/verify/A%2FB%3Fc");
  });

  it("validates member numbers from the URL", () => {
    expect(isValidMemberNumber("SAA-00001")).toBe(true);
    expect(isValidMemberNumber("abc.1_2")).toBe(true);
    for (const bad of ["", " ", "SAA 1", "../x", "a%2Fb", "x".repeat(65), 42, null]) {
      expect(isValidMemberNumber(bad), String(bad)).toBe(false);
    }
  });
});

// MEM-08-3: the verify page shows Active for active and grace, Lapsed for every other status.
describe("verifyStanding", () => {
  it("shows Active for active and grace members", () => {
    expect(VERIFY_STANDING_LABELS[verifyStanding("active")]).toBe("Active");
    expect(VERIFY_STANDING_LABELS[verifyStanding("grace")]).toBe("Active");
  });

  it("shows Lapsed for every other status", () => {
    const others = MEMBER_STATUSES.filter((status) => status !== "active" && status !== "grace");
    expect(others.length).toBe(MEMBER_STATUSES.length - 2);
    for (const status of others) expect([status, VERIFY_STANDING_LABELS[verifyStanding(status)]]).toEqual([status, "Lapsed"]);
  });

  it("marks the card LAPSED or SUSPENDED exactly when the verify page shows Lapsed", () => {
    for (const status of ["active", "grace", "lapsed", "suspended"] as const) {
      const svg = buildCardSvg({ ...card, status });
      const marked = /fill="#b91c1c"[^>]*>(LAPSED|SUSPENDED)</.test(svg);
      expect([status, marked]).toEqual([status, verifyStanding(status) === "lapsed"]);
    }
    expect(buildCardSvg({ ...card, status: "suspended" })).toContain(">SUSPENDED<");
    expect(buildCardSvg({ ...card, status: "lapsed" })).toContain(">LAPSED<");
  });
});

describe("toVerifiedMember", () => {
  it("keeps only name, level and standing", () => {
    expect(
      toVerifiedMember({ full_name: "Ana Sample", level_name: "Regular", standing: "active", email: "ana@example.com", phone: "0917" }),
    ).toEqual({ name: "Ana Sample", levelName: "Regular", standing: "active" });
  });

  it("rejects missing rows and unexpected standings", () => {
    expect(toVerifiedMember(undefined)).toBeNull();
    expect(toVerifiedMember({ full_name: "Ana", level_name: "Regular", standing: "pending_payment" })).toBeNull();
    expect(toVerifiedMember({ full_name: "", level_name: "Regular", standing: "lapsed" })).toBeNull();
  });
});

describe("QR code", () => {
  it("decodes to the member's verify URL", () => {
    expect(decodeQr(qrMatrix(card.verifyUrl))).toBe(card.verifyUrl);
  });

  it("decodes long URLs too", () => {
    const url = verifyUrl("https://deploy-preview-123--thinkbit-membership.netlify.app", "a-very-long-club-slug-name", "ABCDEFGH-000012345");
    expect(decodeQr(qrMatrix(url))).toBe(url);
  });

  it("draws one path segment per run of dark modules", () => {
    expect(qrPath([[true, false], [false, true]])).toBe("M0 0h1v1h-1zM1 1h1v1h-1z");
    expect(qrPath([[true, true, false, true]])).toBe("M0 0h2v1h-2zM3 0h1v1h-1z");
  });
});

describe("buildCardSvg", () => {
  it("shows org name, logo, colour, member name, number, level, expiry and a QR code", () => {
    const svg = buildCardSvg(card);
    expect(svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\"")).toBe(true);
    expect(svg).toContain(">Sample Alumni Association<");
    expect(svg).toContain(`href="${card.logoDataUri}"`);
    expect(svg).toContain('fill="#0f766e"');
    expect(svg).toContain(">Ana Sample<");
    expect(svg).toContain(">SAA-00001<");
    expect(svg).toContain(">Regular<");
    expect(svg).toContain(`>${formatMemberDate("2027-06-30")}<`);
    expect(svg).toMatch(/<path d="M\d+ \d+h\d+v1h-\d+z/);
    expect(svg).toContain(">Scan to verify<");
  });

  it("puts the verify URL in the QR code", () => {
    const svg = buildCardSvg(card);
    expect(svg).toContain(qrPath(qrMatrix(card.verifyUrl)));
  });

  it("escapes names so they cannot inject markup", () => {
    const svg = buildCardSvg({ ...card, memberName: `<script>alert("x")</script> & Co`, orgName: "A'B" });
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co");
    expect(svg).toContain("A&apos;B");
  });

  it("only embeds logos given as image data URIs", () => {
    for (const logoDataUri of ["https://evil.example.com/x.png", 'data:image/png;base64,AA" onload="x', "data:image/svg+xml;base64,PHN2Zz4="]) {
      const svg = buildCardSvg({ ...card, logoDataUri });
      expect(svg).not.toContain("<image");
      expect(svg).toContain(">SA<"); // initials instead
    }
  });

  it("falls back to the default brand colour and shows lifetime and lapsed memberships", () => {
    const svg = buildCardSvg({ ...card, orgColor: null, expiresOn: null, status: "lapsed", logoDataUri: null });
    expect(svg).toContain(`fill="${DEFAULT_BRAND_COLOR}"`);
    expect(svg).toContain(">No end date<");
    expect(svg).toContain(">LAPSED<");
    expect(buildCardSvg({ ...card, orgColor: "red;stroke:url(x)" })).toContain(`fill="${DEFAULT_BRAND_COLOR}"`);
  });

  it("draws readable initials from the full org name when there is no logo", () => {
    const light = buildCardSvg({ ...card, logoDataUri: null, orgColor: "#fde047", orgName: `Alpha ${"x".repeat(60)} Club` });
    expect(light).toContain('fill="#111827" text-anchor="middle">AC<');
    const dark = buildCardSvg({ ...card, logoDataUri: null, orgColor: "#0f766e" });
    expect(dark).toContain('fill="#0f766e" text-anchor="middle">SA<');
  });

    it("does not mark an active card as lapsed", () => {
    expect(buildCardSvg(card)).not.toContain("LAPSED");
  });

  it("makes a data URL the browser can load", () => {
    const url = svgDataUrl(buildCardSvg(card));
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);
    expect(decodeURIComponent(url.split(",")[1])).toBe(buildCardSvg(card));
  });
});

describe("text helpers", () => {
  it("escapes XML and drops control characters", () => {
    expect(escapeXml(`a<b>&"c'\u0000\u0007d`)).toBe("a&lt;b&gt;&amp;&quot;c&apos;d");
  });

  it("truncates long text with an ellipsis", () => {
    expect(truncate("  Ana   Sample ", 20)).toBe("Ana Sample");
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
  });

  it("shrinks the font for long text, down to a minimum", () => {
    expect(fitFontSize("Short", 38, 24, 22)).toBe(38);
    expect(fitFontSize("x".repeat(30), 38, 24, 22)).toBe(30);
    expect(fitFontSize("x".repeat(80), 38, 24, 22)).toBe(22);
  });

  it("makes a safe download file name", () => {
    expect(cardFileName("SAA-00001")).toBe("membership-card-SAA-00001.png");
    expect(cardFileName("../a b")).toBe("membership-card-..-a-b.png");
    expect(cardFileName("///")).toBe("membership-card-member.png");
  });
});

// MEM-08-4: readable on a phone, enough contrast on every brand colour, alt text for the QR code.
describe("card accessibility", () => {
  type TextNode = { x: number; y: number; size: number; fill: string; value: string; opacity: string | null };
  const textNodes = (svg: string): TextNode[] =>
    [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="([\d.]+)"([^>]*)>([^<]*)<\/text>/g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      size: Number(m[3]),
      fill: /fill="(#[0-9a-f]{6})"/i.exec(m[4])?.[1] ?? "",
      value: m[5],
      opacity: /opacity="([^"]+)"/.exec(m[4])?.[1] ?? null,
    }));
  // Text above y=148 sits on the brand-coloured header, except the initials on the white logo tile.
  const background = (node: TextNode, brand: string) => (node.y < 148 && node.x > 140 ? brand : "#ffffff");

  it("has at least 4.5:1 contrast for every text on every brand colour, at full opacity", () => {
    const brands = ["#0f766e", "#facc15", "#3b82f6", "#777777", "#e11d48", "#ffffff", "#000000", "#22c55e", "#a855f7", "#f97316"];
    for (const orgColor of brands) {
      for (const status of ["active", "lapsed"] as const) {
        const nodes = textNodes(buildCardSvg({ ...card, orgColor, logoDataUri: null, status }));
        expect(nodes.length).toBeGreaterThan(8);
        for (const node of nodes) {
          expect(node.opacity).toBeNull();
          const ratio = contrastRatio(node.fill, background(node, orgColor));
          expect([orgColor, node.value, ratio >= MIN_TEXT_CONTRAST]).toEqual([orgColor, node.value, true]);
        }
      }
    }
  });

  it("keeps the smallest text readable when the card is shown 343 px wide on a 375 px phone", () => {
    const long = buildCardSvg({
      ...card,
      orgName: "Sample Cycling Club of Metro Manila and Nearby Provinces",
      memberName: "Ana Maria Concepcion Sample-Delos Reyes y Fakename",
      levelName: "Lifetime Grandmaster Patron Supporter",
      memberNo: "SAMPLE-CYCLING-2026-000001",
    });
    const nodes = textNodes(long);
    const smallest = Math.min(...nodes.map((n) => n.size));
    // 18 SVG units = 7.2 CSS px at 343 px wide (856 → 343 is 0.4x), and 36 px in the 2x PNG.
    expect(smallest).toBeGreaterThanOrEqual(18);
    const labels = nodes.filter((n) => ["MEMBER", "MEMBER NO.", "LEVEL", "VALID UNTIL", "Scan to verify"].includes(n.value));
    expect(labels.map((n) => n.size)).toEqual([20, 20, 20, 20, 20]);
    // The level has its own full-width row, so a long one stays large.
    const level = nodes.find((n) => n.value.startsWith("Lifetime"));
    expect(level?.value).toBe("Lifetime Grandmaster Patron Suppo…");
    expect(level?.size).toBeGreaterThanOrEqual(22);
  });

  it("keeps the details clear of the QR code and the bottom stripe", () => {
    const svg = buildCardSvg({ ...card, status: "suspended", levelName: "Lifetime Grandmaster Patron Supporter" });
    for (const n of textNodes(svg).filter((t) => t.y > 148 && t.x < 596)) {
      // Rough width: bold Arial averages about 0.62 em per character (letter-spacing added).
      const width = n.value.length * (n.size * 0.62 + (n.value === "SUSPENDED" ? 2 : 0));
      expect(n.x + width, n.value).toBeLessThan(590);
      expect(n.y, n.value).toBeLessThan(540 - 14 - 8);
    }
  });

  it("describes every printed value and the QR code's link in the alt text", () => {
    const alt = cardAltText({
      orgName: "Sample Alumni Association",
      memberName: "Ana Sample",
      memberNo: "SAA-00001",
      levelName: "Regular",
      expiresOn: "2027-06-30",
      statusLabel: "Active",
      verifyUrl: "https://membership.example.com/o/sample-alumni/verify/SAA-00001",
    });
    for (const part of ["Sample Alumni Association", "Ana Sample", "SAA-00001", "Regular", formatMemberDate("2027-06-30"), "Active"]) {
      expect(alt).toContain(part);
    }
    expect(alt).toContain("QR code linking to the verify page https://membership.example.com/o/sample-alumni/verify/SAA-00001");
    expect(cardAltText({ orgName: "O", memberName: "M", memberNo: "N", levelName: "L", expiresOn: null, statusLabel: "Grace", verifyUrl: "u" })).toContain(
      "valid until no end date",
    );
  });
});
