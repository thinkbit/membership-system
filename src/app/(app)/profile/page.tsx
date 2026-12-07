import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Profile" };

export default function Page() {
  return <PlaceholderPage path="/profile" />;
}
