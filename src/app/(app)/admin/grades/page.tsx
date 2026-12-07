import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Grades" };

export default function Page() {
  return <PlaceholderPage path="/admin/grades" />;
}
