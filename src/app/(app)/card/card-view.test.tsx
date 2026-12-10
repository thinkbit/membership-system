import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CardView } from "./card-view";

/* MEM-08-4: the card image has a full text alternative and its controls work by keyboard. */

const ALT = "Membership card of Sample Alumni Association for Ana Sample: member number SAA-00001";
const html = renderToStaticMarkup(
  <CardView
    src="data:image/svg+xml;base64,PHN2Zy8+"
    width={1012}
    height={638}
    scale={2}
    fileName="membership-card-SAA-00001.png"
    alt={ALT}
    verifyUrl="https://example.com/o/sample-alumni/verify/SAA-00001"
  />,
);

describe("CardView", () => {
  it("gives the card image its alt text and lets it scale to the screen width", () => {
    const img = /<img[^>]*>/.exec(html)?.[0] ?? "";
    expect(img).toContain(`alt="${ALT}"`);
    expect(img).toContain("w-full");
    expect(img).toContain("h-auto");
  });

  it("uses a plain button for the download, not a submit", () => {
    expect(html).toMatch(/<button[^>]*type="button"[\s\S]*?Download PNG<\/button>/);
  });

  it("links to the verify page and says it opens a new tab", () => {
    const link = /<a[^>]*href="https:\/\/example.com\/o\/sample-alumni\/verify\/SAA-00001"[^>]*>[\s\S]*?<\/a>/.exec(html)?.[0] ?? "";
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(link).toContain("Open verify page");
    expect(link).toMatch(/<span class="sr-only"> \(opens in a new tab\)<\/span>/);
  });

  it("has a live region for the download result", () => {
    expect(html).toMatch(/<p role="status" class="sr-only">/);
  });
});
