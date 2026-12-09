import { Suspense } from "react";
import { redirect } from "next/navigation";

import { MyMemberships, MyMembershipsSkeleton } from "@/components/my-memberships";
import { PlaceholderPage } from "@/components/placeholder-page";
import { requireUser } from "@/lib/auth/session";

export default async function DashboardPage() {
  const user = await requireUser();
  if (user.role === "admin") redirect("/admin");
  return (
    <div className="space-y-8">
      <PlaceholderPage path="/" />
      <Suspense fallback={<MyMembershipsSkeleton />}>
        <MyMemberships />
      </Suspense>
    </div>
  );
}
