import type { Metadata } from "next";

// Names must not end up in search engines: verify pages (found or "No member found") are for
// people who scan a card. In a layout so not-found.tsx gets it too.
export const metadata: Metadata = { title: "Verify a member", robots: { index: false, follow: false } };

export default function VerifyLayout({ children }: LayoutProps<"/o/[slug]/verify/[memberNo]">) {
  return children;
}
