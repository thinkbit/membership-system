import jsQR from "jsqr";
import { describe, expect, it } from "vitest";

import { formatMemberDate } from "./member-list";
import { MEMBER_STATUSES } from "./member-status";
import {
  buildCardSvg,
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
