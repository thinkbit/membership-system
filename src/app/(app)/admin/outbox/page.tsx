import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Outbox" };

export default function Page() {
  return <PlaceholderPage path="/admin/outbox" />;
}
