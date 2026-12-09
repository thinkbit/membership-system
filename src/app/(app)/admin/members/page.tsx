import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Members" };

/**
 * Platform admin (read-only) entry point: one row per organization with its member count, linking
 * to that org's members table at /o/[slug]/members (where officers search, filter and sort).
 * admin/layout.tsx already requires the platform admin role.
 */
export default async function AdminMembersPage() {
  const supabase = await createClient();
  const { data: orgs } = await supabase.from("organizations").select("id, slug, name").order("name");

  const counts = await Promise.all(
    (orgs ?? []).map(async (org) => {
      const { count } = await supabase
        .from("members")
        .select("id", { count: "exact", head: true })
        .eq("org_id", org.id);
      return count ?? 0;
    }),
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-muted-foreground">
          All organizations, read-only. Open one to search, filter and sort its members.
        </p>
      </div>

      {!orgs?.length ? (
        <EmptyState icon={Users} title="No organizations yet" />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Member counts per organization</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Organization
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Members
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {orgs.map((org, i) => (
                <tr key={org.id}>
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    <Link
                      href={`/o/${org.slug}/members`}
                      className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {org.name}
                    </Link>
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{counts[i].toLocaleString("en-PH")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
