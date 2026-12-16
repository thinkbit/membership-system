import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PublicDirectoryNotFound from "./not-found";

/* MEM-08-5: rendered inside the public layout's <main>, so it must not add a second main landmark. */
describe("public directory not found", () => {
  it("has one h1, no <main> of its own, and a link to the directory index", () => {
    const html = renderToStaticMarkup(<PublicDirectoryNotFound />);
    expect(html).not.toContain("<main");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*href="\/directory"[^>]*>See club directories<\/a>/);
  });
});
