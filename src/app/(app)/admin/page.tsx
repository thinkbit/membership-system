import type { Metadata } from "next";
import { LayoutDashboard } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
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
    <Page>
      <PageHeader
        title="Dashboards"
        description="All organizations, read-only. Open one to see its members by status, renewals due and dues collected."
      />

      {!orgs?.length ? (
        <EmptyState icon={LayoutDashboard} title="No organizations yet" />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {orgs.map((org) => (
            <li key={org.id} className="px-4 py-3">
              <TextLink href={`/o/${org.slug}/dashboard`} className="inline-flex items-center gap-2">
                <LayoutDashboard aria-hidden="true" className="size-4" />
                {org.name}
              </TextLink>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
