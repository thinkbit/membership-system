import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/*
 * MEM-08-4: the profile and photo forms work by keyboard with labelled controls. Rendered to
 * markup (no DOM), so these check the structure a keyboard or screen-reader user relies on.
 */

vi.mock("./actions", () => ({ updateProfile: vi.fn(), updateProfilePhoto: vi.fn() }));

const { ProfileForm } = await import("./profile-form");
const { PhotoForm } = await import("./photo-form");

const labelFor = (html: string, id: string) => new RegExp(`<label[^>]*for="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(html)?.[1];
const tag = (html: string, re: RegExp) => re.exec(html)?.[0] ?? "";
const forms = (html: string) => html.match(/<form[\s\S]*?<\/form>/g) ?? [];

describe("ProfileForm", () => {
  const html = renderToStaticMarkup(<ProfileForm initial={{ displayName: "Ana Sample", phone: "" }} />);

  it("labels every field and marks the required one in text", () => {
    expect(labelFor(html, "display_name")).toContain("Display name");
    expect(labelFor(html, "display_name")).toContain("(required)");
    expect(labelFor(html, "phone")).toContain("Mobile or phone number");
  });

  it("links the phone hint to its field and uses phone autocomplete", () => {
    const phone = tag(html, /<input[^>]*id="phone"[^>]*>/);
    expect(phone).toContain('aria-describedby="phone-hint"');
    expect(phone).toContain('type="tel"');
    expect(phone).toMatch(/autocomplete="tel"/i);
    expect(html).toContain('id="phone-hint"');
  });

  it("submits with a real submit button", () => {
    expect(tag(html, /<button[^>]*>[\s\S]*?<\/button>/)).toMatch(/type="submit"[\s\S]*Save changes/);
  });
});

describe("PhotoForm", () => {
  it("keeps Remove photo in its own form, so Enter in the upload form cannot remove the photo", () => {
    const html = renderToStaticMarkup(<PhotoForm photoUrl="https://example.com/p.png" initials="AS" canUpload />);
    const [remove, upload] = forms(html);
    expect(forms(html)).toHaveLength(2);
    expect(remove).toContain('name="intent" value="remove"');
    expect(remove).toMatch(/<button[^>]*type="submit"[\s\S]*Remove photo/);
    expect(upload).toContain('name="intent" value="upload"');
    expect(upload).not.toContain("Remove photo");
  });

  it("labels the file input, limits it to images and describes the limits", () => {
    const html = renderToStaticMarkup(<PhotoForm photoUrl={null} initials="AS" canUpload />);
    expect(labelFor(html, "photo")).toBe("Upload a photo");
    const input = tag(html, /<input[^>]*id="photo"[^>]*>/);
    expect(input).toContain('type="file"');
    expect(input).toContain('accept="image/jpeg,image/png,image/webp"');
    expect(input).toContain('aria-describedby="photo-hint"');
    expect(html).toMatch(/<button[^>]*type="submit"[\s\S]*Upload photo/);
    expect(html).not.toContain("Remove photo");
  });

  it("explains why upload is unavailable when no membership is linked", () => {
    const html = renderToStaticMarkup(<PhotoForm photoUrl={null} initials="AS" canUpload={false} />);
    expect(html).not.toContain('type="file"');
    expect(html).toContain("once a membership is linked");
  });

  it("does not put aria-label on the initials fallback (axe: aria on a span without a role)", () => {
    const html = renderToStaticMarkup(<PhotoForm photoUrl={null} initials="AS" canUpload />);
    expect(html).not.toMatch(/<span[^>]*aria-label/);
  });
});
