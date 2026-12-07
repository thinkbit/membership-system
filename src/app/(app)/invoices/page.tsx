import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Dues & invoices" };

export default function Page() {
  return <PlaceholderPage path="/invoices" />;
}
