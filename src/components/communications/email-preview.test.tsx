import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { renderMergeFields } from "@/lib/domain/email-template";

import { EmailPreview } from "./email-preview";

/*
 * MEM-09-3: HTML and script typed into a template, an announcement or a member's name are plain
 * text everywhere an email is shown: the template preview, the outbox viewer and the member
 * portal. They are escaped, never turned into elements.
 */

const HOSTILE = `<script>alert("x")</script><img src=x onerror=alert(1)><b>bold</b>`;

describe("EmailPreview", () => {
  it("shows HTML and script in the subject, text and recipient as characters", () => {
    const { text } = renderMergeFields(`Hi {{name}},\n${HOSTILE}`, { name: `<i>Ana</i>` });
    const html = renderToStaticMarkup(
      <EmailPreview subject={`Dues ${HOSTILE}`} text={text} meta={[{ label: "To", value: `<u>ana@example.com</u>` }]} />,
    );
    expect(html).not.toMatch(/<script|<img|<b>|<i>|<u>/);
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("Hi &lt;i&gt;Ana&lt;/i&gt;,");
    expect(html).toContain("&lt;u&gt;ana@example.com&lt;/u&gt;");
  });

  it("does not expand merge-field syntax inside a filled-in value", () => {
    const { text } = renderMergeFields("Hi {{name}}", { name: "{{amount}}", amount: "₱1,500.00" });
    expect(text).toBe("Hi {{amount}}");
  });
});

vi.mock("@/lib/announcements", () => ({
  MY_ANNOUNCEMENTS_LIMIT: 50,
  getMyAnnouncements: vi.fn(async () => [
    {
      announcementId: "e9200000-0000-4000-8000-000000000001",
      orgName: "Sample <b>Alumni</b>",
      subject: `Reunion ${HOSTILE}`,
      text: `Hi Ana,\n${HOSTILE}`,
      sentAt: "2026-12-15T01:00:00Z",
    },
  ]),
}));

describe("member portal announcements", () => {
  it("shows a received announcement's HTML and script as characters, with the Manila send time", async () => {
    const Page = (await import("@/app/(app)/announcements/page")).default;
    const html = renderToStaticMarkup(await Page());
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).toContain("Reunion &lt;script&gt;");
    expect(html).toContain("Sample &lt;b&gt;Alumni&lt;/b&gt;");
    expect(html).toContain("15 Dec 2026, 9:00 AM");
  });
});
