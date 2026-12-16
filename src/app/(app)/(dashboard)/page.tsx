import { redirect } from "next/navigation";

import { MemberDashboard } from "@/components/member-portal/member-dashboard";
import { requireUser } from "@/lib/auth/session";

// Loading and error states: loading.tsx and error.tsx next to this page (route group (dashboard),
// so they cover the dashboard only, not every page of the app).
export default async function DashboardPage() {
  const user = await requireUser();
  if (user.role === "admin") redirect("/admin");
  return <MemberDashboard user={user} />;
}
