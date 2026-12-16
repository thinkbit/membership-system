import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MembershipNotFound from "./not-found";

/* MEM-08-4: rendered inside the app shell's <main>, so it must not add a second main landmark. */
describe("membership not found", () => {
  const html = renderToStaticMarkup(<MembershipNotFound />);

  it("has no <main> of its own and one h1", () => {
    expect(html).not.toContain("<main");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Membership not found");
  });

  it("links back to the dashboard", () => {
    expect(html).toMatch(/<a[^>]*href="\/"[^>]*>Back to dashboard<\/a>/);
  });
});
