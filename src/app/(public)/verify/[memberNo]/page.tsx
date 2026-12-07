import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Verify a member" };

export default function Page() {
  return <PlaceholderPage path="/verify" />;
}
