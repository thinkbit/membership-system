import { Suspense } from "react";
import { redirect } from "next/navigation";

import { MemberDashboard, MemberDashboardSkeleton } from "@/components/member-portal/member-dashboard";
import { requireUser } from "@/lib/auth/session";

export default async function DashboardPage() {
  const user = await requireUser();
  if (user.role === "admin") redirect("/admin");
  return (
    <Suspense fallback={<MemberDashboardSkeleton />}>
      <MemberDashboard user={user} />
    </Suspense>
  );
}
