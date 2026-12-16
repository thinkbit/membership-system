import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { parseDirectoryPage, parseDirectoryQuery } from "@/lib/domain/member-directory";

/* MEM-08-5: the directory list shows only what each entry carries, and its form is labelled. */

vi.mock("next/form", () => ({
  default: ({ children, ...props }: React.ComponentProps<"form">) => <form {...props}>{children}</form>,
}));

const { DirectoryResults } = await import("./directory-results");
const { DirectorySearchForm } = await import("./directory-search-form");

const LEVEL = "c0000000-0000-4000-8000-000000000011";

const page = (overrides: Record<string, unknown> = {}, includeContact = true) =>
  parseDirectoryPage(
    {
      total: 2,
      page: 1,
      page_size: 24,
      entries: [
        {
          name: "Ana Sample",
          level: "Regular",
          batch: "2010",
          member_since: "2020-06-01",
          email: "ana.sample@example.com",
          phone: "0917 000 0005",
          custom: [{ label: "Course / Degree", value: "BS Sample Science" }],
        },
        { name: "Ben <script>Sample</script>" },
      ],
      levels: [{ id: LEVEL, name: "Regular" }],
      batches: ["2010"],
      ...overrides,
    },
    { includeContact },
  );

const cards = (html: string) => html.match(/<li[\s\S]*?<\/li>/g) ?? [];

describe("DirectoryResults", () => {
  const basePath = "/o/sample-alumni/directory";

  it("shows each member's chosen details, with mail and phone links", () => {
    const html = renderToStaticMarkup(<DirectoryResults page={page()} query={parseDirectoryQuery({})} basePath={basePath} />);
    const [ana, ben] = cards(html);
    expect(ana).toContain("<h3");
    for (const text of ["Ana Sample", "Regular", "2010", "Jun 1, 2020", "Course / Degree", "BS Sample Science"]) {
      expect(ana).toContain(text);
    }
    expect(ana).toContain('href="mailto:ana.sample@example.com"');
    expect(ana).toContain('href="tel:09170000005"');
    expect(ben).toContain("Ben &lt;script&gt;Sample&lt;/script&gt;");
    expect(ben).toContain("Shares their name only.");
    expect(ben).not.toContain("<dl");
    expect(html).toContain("2 members");
  });

  it("never renders email or phone for the public page", () => {
    const html = renderToStaticMarkup(
      <DirectoryResults page={page({}, false)} query={parseDirectoryQuery({})} basePath={basePath} />,
    );
    expect(html).not.toContain("ana.sample@example.com");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("tel:");
  });

  it("pages with links that keep the search and filters", () => {
    const query = parseDirectoryQuery({ q: "Sample", batch: "2010", page: "2" });
    const html = renderToStaticMarkup(
      <DirectoryResults page={page({ total: 60, page: 2 })} query={query} basePath={basePath} />,
    );
    expect(html).toContain('aria-label="Pagination"');
    expect(html).toContain(`href="${basePath}?q=Sample&amp;batch=2010"`);
    expect(html).toContain(`href="${basePath}?q=Sample&amp;batch=2010&amp;page=3"`);
    expect(html).toContain("Page 2 of 3");
  });

  it("says when a search finds no one, and when no one is listed", () => {
    const empty = page({ total: 0, entries: [], levels: [], batches: [] });
    expect(renderToStaticMarkup(<DirectoryResults page={empty} query={parseDirectoryQuery({ q: "zzz" })} basePath={basePath} />)).toContain(
      "No members found",
    );
    expect(renderToStaticMarkup(<DirectoryResults page={empty} query={parseDirectoryQuery({})} basePath={basePath} />)).toContain(
      "No one is listed yet",
    );
  });
});

describe("DirectorySearchForm", () => {
  it("labels the name search and both filters, and offers only the given levels and batches", () => {
    const html = renderToStaticMarkup(
      <DirectorySearchForm
        action="/o/sample-alumni/directory"
        query={parseDirectoryQuery({ level: LEVEL })}
        levels={[{ id: LEVEL, name: "Regular" }]}
        batches={["2010", "2011"]}
      />,
    );
    expect(html).toContain('role="search"');
    for (const [id, label] of [
      ["directory-q", "Name"],
      ["directory-level", "Level"],
      ["directory-batch", "Batch"],
    ]) {
      expect(html).toMatch(new RegExp(`<label[^>]*for="${id}"[^>]*>${label}</label>`));
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(new RegExp(`<option value="${LEVEL}" selected="">Regular</option>`));
    expect(html.match(/<option/g)).toHaveLength(5);
    expect(html).toMatch(/<button[^>]*type="submit"[\s\S]*Search<\/button>/);
    expect(html).toContain(">Clear</a>");
  });
});
