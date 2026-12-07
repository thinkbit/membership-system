import { redirect } from "next/navigation";

import { PlaceholderPage } from "@/components/placeholder-page";
import { requireUser } from "@/lib/auth/session";

export default async function DashboardPage() {
  const user = await requireUser();
  if (user.role === "admin") redirect("/admin");
  return <PlaceholderPage path="/" />;
}
