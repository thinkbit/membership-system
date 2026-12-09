import type { Metadata } from "next";
import Link from "next/link";
import { LayoutDashboard } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Admin dashboard" };

/**
 * Platform admin (read-only) entry point to the KPI dashboards: one link per organization to
 * /o/[slug]/dashboard. KPIs are always per org, so numbers from different orgs never mix.
 * admin/layout.tsx already requires the platform admin role.
 */
export default async function AdminDashboardPage() {
  const supabase = await createClient();
  const { data: orgs } = await supabase.from("organizations").select("id, slug, name").order("name");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboards</h1>
        <p className="text-sm text-muted-foreground">
          All organizations, read-only. Open one to see its members by status, renewals due and dues collected.
        </p>
      </div>

      {!orgs?.length ? (
        <EmptyState icon={LayoutDashboard} title="No organizations yet" />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {orgs.map((org) => (
            <li key={org.id} className="px-4 py-3">
              <Link
                href={`/o/${org.slug}/dashboard`}
                className="inline-flex items-center gap-2 rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <LayoutDashboard aria-hidden="true" className="size-4" />
                {org.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
